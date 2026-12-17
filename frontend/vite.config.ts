import {defineConfig} from 'vite';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({plugins:[tailwindcss()],server:{proxy:{'/api':{target:'http://backend:8000',changeOrigin:true,timeout:240000,proxyTimeout:240000}}}});
