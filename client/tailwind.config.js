/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        volt: {
          DEFAULT: "#d9ff4a",
          soft: "#ecff99",
          dim: "#9fbf33"
        },
        stadium: {
          950: "#04080a",
          900: "#081217",
          850: "#0b1820",
          800: "#10232c",
          700: "#193642",
          600: "#264b58",
          500: "#3a6472",
          400: "#8ca7b0",
          300: "#bfd2d8"
        }
      }
    }
  },
  plugins: []
};
