const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');
fs.mkdirSync(DIR, { recursive: true });

let data = { nextId: 1, lastHeight: null, users: {}, deposits: {} };
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e; // never silently reset: user IDs would be reused
}

const byAddress = new Map(Object.values(data.users).map((u) => [u.address, u.id]));

function save() {
  const fd = fs.openSync(FILE + '.tmp', 'w');
  fs.writeFileSync(fd, JSON.stringify(data, null, 2));
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(FILE + '.tmp', FILE);
}

module.exports = { data, byAddress, save };
