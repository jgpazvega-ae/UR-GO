// UR GO application node for PolyScope X: a custom element that embeds the Core UI served by the backend container.
// UNVERIFIED glue: the exact SDK entry-point (Angular component / behavior worker) must follow the official SDK template.
// `applicationAPI.getContainerContributionURL` is the documented way to obtain the ingress URL (check your SDK version).
class UrGoApp extends HTMLElement {
  set presenterAPI(api) { this._api = api; this.render(); }
  set applicationAPI(api) { this._app = api; this.render(); }
  connectedCallback() { this.render(); }
  async render() {
    if (!this.isConnected) return;
    this.style.cssText = 'display:block;height:100%;width:100%';
    let url = null;
    try { url = await this._app?.getContainerContributionURL?.('urgo', 'ur-go', 'ur-go-core', 'api'); } catch (e) { /* shown below */ }
    this.replaceChildren();
    if (!url) { const p = document.createElement('p'); p.textContent = 'UR GO: backend URL not available (SDK integration unverified).'; this.append(p); return; }
    const f = document.createElement('iframe'); f.src = String(url).replace(/\/?$/, '/'); f.style.cssText = 'border:0;width:100%;height:100%'; this.append(f);
  }
}
if (!customElements.get('ur-go-app')) customElements.define('ur-go-app', UrGoApp);
