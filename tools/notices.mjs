import { readFileSync, writeFileSync } from 'node:fs'

const licenses = ['react','react-dom','scheduler','lucide-react','vite'].map(name => {
  const dir = 'node_modules/' + name + '/'
  const version = JSON.parse(readFileSync(dir + 'package.json', 'utf8')).version
  const text = readFileSync(dir + (name === 'vite' ? 'LICENSE.md' : 'LICENSE'), 'utf8')
  return name + ' ' + version + '\n' + text.split('\n# Licenses of bundled dependencies')[0].trim()
})
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', licenses.join('\n\n') + '\n')
