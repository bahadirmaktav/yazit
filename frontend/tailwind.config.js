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
        // YAZIT teması — göz yormayan grafit zemin + yumuşak nane vurgu
        night: {
          DEFAULT: '#0d1015', // sayfa zemini (saf siyah değil)
          panel: '#13171e',   // kartlar
          raised: '#1a1f28',  // menü, modal, input
          edge: '#232934',    // ince kenarlar
          strong: '#323a47',  // vurgulu kenar / hover
        },
        fg: {
          DEFAULT: '#e4e7ec', // ana metin (saf beyaz değil)
          soft: '#a0a8b5',    // ikincil metin
          mute: '#697282',    // ipucu / placeholder
        },
        accent: {
          DEFAULT: '#5fd4b8',
          hover: '#7de0c8',
          ink: '#05241d',     // vurgu zemin üzerindeki metin
        },
      },
    },
  },
  plugins: [],
}
