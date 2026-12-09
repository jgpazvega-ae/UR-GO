// UR GO application node (presenter). Shows the UR GO Core UI, which is served by the backend container through its ingress.
// Contract (verified against the PolyScope X SDK 6.7.115 samples): the platform sets `applicationNode` and `applicationAPI`;
// `applicationAPI.getContainerContributionURL(vendorId, urcapId, containerId, ingressId)` returns the ingress URL.
// NOT built or run on PolyScope X yet - see polyscopex/README.md.
const VENDOR_ID = 'urgo';
const URCAP_ID = 'ur-go';
const CONTAINER_ID = 'ur-go-core';
const INGRESS_ID = 'api';

class UrGoAppComponent extends HTMLElement {
  constructor() {
    super();
    this._applicationNode = null;
    this._applicationAPI = null;
  }

  get applicationNode() { return this._applicationNode; }
  set applicationNode(value) { this._applicationNode = value; this.render(); }

  get applicationAPI() { return this._applicationAPI; }
  set applicationAPI(value) { this._applicationAPI = value; this.render(); }

  connectedCallback() { this.render(); }

  render() {
    if (!this.isConnected || !this._applicationAPI) return;
    this.style.cssText = 'display:block;height:100%;width:100%';
    let url = null;
    try { url = this._applicationAPI.getContainerContributionURL(VENDOR_ID, URCAP_ID, CONTAINER_ID, INGRESS_ID); } catch (e) { /* reported below */ }
    this.replaceChildren();
    if (!url) {
      const p = document.createElement('p');
      p.textContent = 'UR GO: the backend container URL is not available. Check that the UR GO backend container is running.';
      this.append(p);
      return;
    }
    // The Core UI is first-party content from our own container; sandbox it anyway and allow only what it needs.
    const frame = document.createElement('iframe');
    frame.src = String(url).replace(/\/?$/, '/');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
    frame.style.cssText = 'border:0;width:100%;height:100%';
    this.append(frame);
  }
}

if (!window.customElements.get('urgo-ur-go-app')) window.customElements.define('urgo-ur-go-app', UrGoAppComponent);
