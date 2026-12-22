import { defineConfig } from 'vite'
// GitHub Pages가 main 브랜치의 docs/ 폴더를 그대로 서비스한다
export default defineConfig({ base: './', build: { outDir: 'docs', chunkSizeWarningLimit: 1200 } })
