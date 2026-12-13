export default [{
  files: ['js/**/*.js','tools/**/*.{js,mjs}'],
  languageOptions: {ecmaVersion: 'latest', sourceType: 'module', globals: Object.fromEntries(
    'Bun Response Request URL Buffer process document window location localStorage matchMedia navigator Node Element HTMLElement HTMLDetailsElement HTMLAnchorElement console innerWidth innerHeight getComputedStyle CSS IntersectionObserver requestAnimationFrame scrollTo'.split(' ').map(key => [key,'readonly'])
  )},
  rules: {
    'no-undef':'error', 'no-unused-vars':['error',{args:'after-used',caughtErrors:'none'}],
    'no-constant-condition':'error', 'no-dupe-keys':'error', 'no-unreachable':'error',
    'no-fallthrough':'error', 'no-eval':'error', 'no-implied-eval':'error', 'eqeqeq':'error',
    'no-cond-assign':'error', 'no-unsafe-finally':'error', 'no-self-assign':'error'
  }
}];
