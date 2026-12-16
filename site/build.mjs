import {build} from 'vite'
import {copyFile, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const site = fileURLToPath(new URL('./',import.meta.url))
const output = fileURLToPath(new URL('../docs/',import.meta.url))
await build({
  configFile:false, root:site, base:'./', publicDir:false,
  build:{outDir:output,emptyOutDir:true,sourcemap:false},
})
await copyFile(new URL('../public/swift.svg',import.meta.url),new URL('../docs/swift.svg',import.meta.url))
await copyFile(new URL('../THIRD-PARTY-NOTICES.txt',import.meta.url),new URL('../docs/notices.txt',import.meta.url))
await writeFile(new URL('../docs/.nojekyll',import.meta.url),'')
