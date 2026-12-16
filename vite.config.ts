import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'

export default defineConfig({
  plugins:[react()],
  server:{
    host:'127.0.0.1',
    fs:{deny:['.env','.env.*','**/.private/**','**/.wa-auth/**','**/*.sqlite*','**/*.pem','**/.git/**','**/server/**','**/server.ts']}
  }
})

