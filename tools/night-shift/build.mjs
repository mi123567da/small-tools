import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'

const read = file => readFileSync(new URL('src/' + file, import.meta.url), 'utf8').trim()
let page = read('shell.html')
const files = { CSS: 'style.css', ENGINE: 'engine.js', ART: 'valley.js', UI: 'ui.js' }
for (const [part, file] of Object.entries(files)) {
  const mark = '/*' + part + '*/'
  if (!page.includes(mark)) throw new Error('模板缺少 ' + mark)
  const code = read(file)
  if (file.endsWith('.js')) new Script(code, { filename: file })
  page = page.replace(mark, () => code)
}
writeFileSync(new URL('夜班道岔.html', import.meta.url), page + '\n', 'utf8')
console.log('已生成 夜班道岔.html')
