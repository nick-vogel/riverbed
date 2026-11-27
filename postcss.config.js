const config = {
  plugins: {
    '@tailwindcss/postcss': {},
    // The wrap-layer plugin keeps globals.css under @layer tailwind for
    // Payload-admin cascade coexistence.
    './postcss-wrap-layer.js': {},
  },
}

export default config
