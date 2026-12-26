// Creates an administrator of the website, or changes the password if the name exists, which
// also closes the sessions that were open:
//   npm run admin:user
const readline = require('readline/promises');
const { Writable } = require('stream');
const admins = require('../services/admin');
const db = require('../services/db');

const MIN_LENGTH = 12;
const MAX_LENGTH = 200; // the website does not accept longer ones

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  }
});

async function run() {
  const terminal = readline.createInterface({ input: process.stdin, output, terminal: true });
  terminal.on('SIGINT', () => process.exit(130));
  const askHidden = async question => {
    process.stdout.write(question);
    hidden = true;
    const answer = await terminal.question('');
    hidden = false;
    process.stdout.write('\n');
    return answer;
  };

  try {
    const username = (await terminal.question('Username: ')).trim();
    if (!/^[\w.@-]{1,50}$/.test(username)) throw new Error('The username has 1 to 50 letters, numbers or . _ - @');
    const password = await askHidden(`Password (${MIN_LENGTH} characters or more): `);
    if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
      throw new Error(`The password must have ${MIN_LENGTH} to ${MAX_LENGTH} characters`);
    }
    if (await askHidden('Repeat the password: ') !== password) throw new Error('The passwords are different');
    await admins.save(username, password);
    console.log(`Saved: ${username} can log in with this password.`);
  } finally {
    terminal.close();
    await db.close();
  }
}

run().catch(err => {
  console.error(err.message);
  process.exit(1);
});
