const express = require('express');
const { exec, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
app.use(express.json());
app.use(cors());

// serve the frontend from /frontend/public
app.use(express.static(path.join(__dirname, '../frontend/public')));

// where my openvpn-install script lives - adjust if you put it somewhere else
const SCRIPT = process.env.OVPN_SCRIPT || '/root/openvpn-install.sh';
// where .ovpn files get dumped (usually root's home directory)
const OVPN_DIR = process.env.OVPN_DIR || '/root';

// wraps openvpn-install.sh calls in a promise so i can await em
// timeout at 60s because sometimes cert generation takes a bit
function runScript(args) {
  return new Promise((resolve, reject) => {
    const cmd = `bash ${SCRIPT} ${args}`;
    exec(cmd, { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject({ error: err.message, stderr });
      resolve({ stdout, stderr });
    });
  });
}

// GET /api/clients - list all clients
app.get('/api/clients', async (req, res) => {
  try {
    const result = await runScript('client list --format json');
    const json = JSON.parse(result.stdout.trim());
    res.json(json);
  } catch (e) {
    res.status(500).json({ error: 'Failed to list clients', details: e });
  }
});

// GET /api/status - currently connected clients
app.get('/api/status', async (req, res) => {
  try {
    const result = await runScript('server status --format json');
    const json = JSON.parse(result.stdout.trim());
    res.json(json);
  } catch (e) {
    res.status(500).json({ error: 'Failed to get server status', details: e });
  }
});

// POST /api/clients - add new client
// body: { name: string, certDays?: number, expiryDate?: string (YYYY-MM-DD) }
app.post('/api/clients', async (req, res) => {
  const { name, certDays, expiryDate } = req.body;
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    return res.status(400).json({ error: 'Invalid client name. Use alphanumeric, _ or - only.' });
  }

  // figure out how many days: explicit certDays > from expiryDate > default (script default)
  let days = null;
  if (certDays !== undefined && certDays !== null && certDays !== '') {
    days = parseInt(certDays, 10);
    if (isNaN(days) || days < 1 || days > 36500) {
      return res.status(400).json({ error: 'certDays must be between 1 and 36500.' });
    }
  } else if (expiryDate) {
    const target = new Date(expiryDate);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    days = Math.round((target - now) / (1000 * 60 * 60 * 24));
    if (days < 1) {
      return res.status(400).json({ error: 'Expiry date must be in the future.' });
    }
  }

  const daysArg = days ? `--cert-days ${days}` : '';
  try {
    await runScript(`client add ${name} ${daysArg}`.trim());
    const ovpnPath = path.join(OVPN_DIR, `${name}.ovpn`);
    res.json({ success: true, name, certDays: days, ovpnPath });
  } catch (e) {
    res.status(500).json({ error: 'Failed to add client', details: e });
  }
});

// DELETE /api/clients/:name - revoke a client
app.delete('/api/clients/:name', async (req, res) => {
  const { name } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    return res.status(400).json({ error: 'Invalid client name.' });
  }
  try {
    await runScript(`client revoke ${name}`);
    res.json({ success: true, name });
  } catch (e) {
    res.status(500).json({ error: 'Failed to revoke client', details: e });
  }
});

// GET /api/clients/:name/download - download .ovpn config file
app.get('/api/clients/:name/download', (req, res) => {
  const { name } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    return res.status(400).json({ error: 'Invalid client name.' });
  }
  const ovpnPath = path.join(OVPN_DIR, `${name}.ovpn`);
  if (!fs.existsSync(ovpnPath)) {
    return res.status(404).json({ error: `Config file not found: ${ovpnPath}` });
  }
  res.download(ovpnPath, `${name}.ovpn`);
});

// POST /api/clients/:name/renew - renew client cert
// body: { certDays?: number, expiryDate?: string (YYYY-MM-DD) }
app.post('/api/clients/:name/renew', async (req, res) => {
  const { name } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    return res.status(400).json({ error: 'Invalid client name.' });
  }

  const { certDays, expiryDate } = req.body || {};
  let days = null;
  if (certDays !== undefined && certDays !== null && certDays !== '') {
    days = parseInt(certDays, 10);
    if (isNaN(days) || days < 1 || days > 36500) {
      return res.status(400).json({ error: 'certDays must be between 1 and 36500.' });
    }
  } else if (expiryDate) {
    const target = new Date(expiryDate);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    days = Math.round((target - now) / (1000 * 60 * 60 * 24));
    if (days < 1) {
      return res.status(400).json({ error: 'Expiry date must be in the future.' });
    }
  }

  const daysArg = days ? `--cert-days ${days}` : '';
  try {
    await runScript(`client renew ${name} ${daysArg}`.trim());
    res.json({ success: true, name, certDays: days });
  } catch (e) {
    res.status(500).json({ error: 'Failed to renew client cert', details: e });
  }
});

// GET /api/server/info - grab some basic info about the openvpn server
app.get('/api/server/info', (req, res) => {
  const serverConf = '/etc/openvpn/server.conf';
  const info = {};
  try {
    if (fs.existsSync(serverConf)) {
      const conf = fs.readFileSync(serverConf, 'utf-8');
      const portMatch = conf.match(/^port\s+(\d+)/m);
      const protoMatch = conf.match(/^proto\s+(\w+)/m);
      const cipherMatch = conf.match(/^data-ciphers\s+(.+)/m) || conf.match(/^cipher\s+(.+)/m);
      if (portMatch) info.port = portMatch[1];
      if (protoMatch) info.protocol = protoMatch[1].toUpperCase();
      if (cipherMatch) info.cipher = cipherMatch[1].trim().split(':')[0];
    }
    // check if the service is actually running
    try {
      execSync('systemctl is-active openvpn@server', { stdio: 'pipe' });
      info.serviceStatus = 'active';
    } catch {
      info.serviceStatus = 'inactive';
    }
    // grab server ip
    try {
      const ip = execSync("hostname -I | awk '{print $1}'", { encoding: 'utf-8' }).trim();
      info.serverIp = ip;
    } catch {}
  } catch (e) {
    info.error = e.message;
  }
  res.json(info);
});

const PORT = process.env.PORT || 7474;
app.listen(PORT, () => {
  console.log(`OpenVPN Panel running on http://0.0.0.0:${PORT}`);
  console.log(`Script path: ${SCRIPT}`);
  console.log(`OVPN dir: ${OVPN_DIR}`);
});
