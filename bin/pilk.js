#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 18 || (major === 18 && minor < 17)) {
  console.error(`pilk needs Node.js 18.17 or newer (you have ${process.version}). Get it from https://nodejs.org`);
  process.exit(1);
}

const { main } = await import('../src/cli.js');
await main();
