const crypto = require('crypto');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function readPassword() {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    return new Promise((resolve, reject) => {
      let input = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', chunk => { input += chunk; });
      process.stdin.on('end', () => resolve(input.replace(/[\r\n]+$/, '')));
      process.stdin.on('error', reject);
    });
  }

  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const wasRaw = input.isRaw;
    let password = '';
    process.stderr.write('Admin password (hidden): ');
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    input.on('data', function onData(key) {
      if (key === '\u0003') {
        input.off('data', onData);
        input.setRawMode(wasRaw);
        input.pause();
        process.stderr.write('\n');
        reject(new Error('Password generation cancelled.'));
        return;
      }
      if (key === '\r' || key === '\n') {
        input.off('data', onData);
        input.setRawMode(wasRaw);
        input.pause();
        process.stderr.write('\n');
        resolve(password);
        return;
      }
      if (key === '\u007f' || key === '\b') {
        password = Array.from(password).slice(0, -1).join('');
        return;
      }
      if (key.length === 1 && key >= ' ') {
        password += key;
        process.stderr.write('*');
      }
    });
    input.on('error', reject);
  });
}

readPassword().then(password => {
  if (password.length < 12) throw new Error('Use an admin password with at least 12 characters.');
  process.stdout.write(hashPassword(password) + '\n');
}).catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
