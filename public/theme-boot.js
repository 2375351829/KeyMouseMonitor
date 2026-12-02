/* 启动前置主题：在 React 挂载前根据本地缓存设置 data-mode，避免暗色用户看到白屏闪一下。 */
(function () {
  try {
    var mode = localStorage.getItem('kmm-theme');
    if (mode !== 'dark' && mode !== 'light') mode = 'light';
    document.documentElement.dataset.mode = mode;
  } catch (e) {
    /* localStorage 不可用时按默认浅色渲染 */
  }
})();
