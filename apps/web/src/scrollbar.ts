/**
 * スクロールバーの幅を測り、CSS の --scrollbar-w に入れる（index.css の .keep-scrollbar-space で使う）。
 * 幅は OS やブラウザの拡大率で変わるので、ウィンドウの大きさが変わったときにも測り直す。
 */
export function trackScrollbarWidth() {
  const measure = () => {
    const outer = document.createElement('div');
    outer.style.cssText = 'position:absolute;top:-999px;width:100px;height:50px;overflow-y:scroll';
    const inner = outer.appendChild(document.createElement('div'));
    document.body.append(outer);
    const w = outer.getBoundingClientRect().width - inner.getBoundingClientRect().width;
    outer.remove();
    document.documentElement.style.setProperty('--scrollbar-w', `${w}px`);
  };
  measure();
  window.addEventListener('resize', measure);
}
