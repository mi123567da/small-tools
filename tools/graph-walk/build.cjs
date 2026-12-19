const fs = require('node:fs');
const path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname,'src',f),'utf8').trim();
const scripts = ['graph.js','art.js','quiz.js','ui.js'].map(src).join('\n\n');
const html = src('shell.html')
  .replace('/* TUXUN_STYLE */',() => '\n'+src('style.css')+'\n')
  .replace('/* TUXUN_SCRIPT */',() => '\n'+scripts+'\n');
fs.writeFileSync(path.join(__dirname,'图巡.html'),html+'\n','utf8');
console.log(`图巡.html · ${Buffer.byteLength(html)+1} bytes`);

