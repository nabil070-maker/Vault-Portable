const sharp = require('sharp');
const fs = require('fs');

fs.mkdirSync('build', { recursive: true });
sharp(fs.readFileSync('renderer/logo.svg'), { density: 384 })
  .resize(512, 512)
  .png()
  .toFile('build/icon.png')
  .then(() => console.log('icon ok'))
  .catch(e => { console.error(e); process.exit(1); });
