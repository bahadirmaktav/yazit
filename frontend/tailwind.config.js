/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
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
        // Açık tema (YAZIT yeniden tasarımı)
        paper: '#f6f6f3',     // göz yormayan kırık beyaz zemin
        ink: {
          DEFAULT: '#1d1d1f', // ana metin
          soft: '#55555c',    // ikincil metin
          mute: '#8e8e95',    // ipucu / placeholder
        },
        line: '#e7e6e1',      // ince çizgiler, kart kenarları
        brand: {
          DEFAULT: '#5046e5',
          hover: '#4338ca',
          soft: '#eeedfd',
        },
      },
    },
  },
  plugins: [],
}
