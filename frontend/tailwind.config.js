/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Geist', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        primary: {
          DEFAULT: '#3b82f6',
          hover: '#2563eb',
        },
        surface: {
          DEFAULT: '#1e1e2e',
          raised: '#2a2a3e',
          border: '#3a3a5c',
        },
        // YAZIT teması (Login + Projects)
        canvas: '#f5f6f8',    // sayfa zemini / input zemini (saf beyaz değil)
        edge: '#e3e5ea',      // ince kenarlar
        ink: {
          DEFAULT: '#0f1115', // ana metin
          soft: '#5b616e',    // ikincil metin
          mute: '#8a909c',    // ipucu / placeholder
        },
        brand: {
          DEFAULT: '#2e2a78', // çivit — butonlar, vurgu
          hover: '#3a35a0',
          deep: '#1e1b4b',    // gradyan başlangıcı
          focus: '#4f46e5',   // focus ring / kenar
        },
        mint: {
          DEFAULT: '#5fd4b8', // ikincil vurgu (koyu zemin üzerinde)
          ink: '#05241d',     // mint zemin üzerindeki metin
        },
      },
    },
  },
  plugins: [],
}
