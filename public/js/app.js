/* Legacy compatibility entrypoint. The maintained client is served as backend-owned chunks. */
(() => {
  if (document.querySelector('script[src^="/assets/app-loader.js"]')) return;
  const page = location.pathname.replace(/\.html$/, '') || '/';
  const loader = document.createElement('script');
  loader.src = `/assets/app-loader.js?page=${encodeURIComponent(page)}`;
  loader.defer = true;
  document.head.appendChild(loader);
})();
