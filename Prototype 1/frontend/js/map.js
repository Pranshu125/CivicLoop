/**
 * Hybrid CivicLoop Map Engine:
 *   1. "3d-streets": Live WebGL MapLibre GL JS + Carto Voyager + 3D Extruded Buildings
 *   2. "satellite":  Live Esri World Imagery aerial photography + translucent 3D buildings & Ward GIS
 *   3. "blueprint":  Self-contained Urban Blueprint GIS SVG vector map (zero-network fallback)
 */

const CARTO_VOYAGER_STYLE_URL = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";

const SATELLITE_STYLE = {
  version: 8,
  sources: {
    "esri-satellite": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Tiles &copy; Esri World Imagery",
    },
  },
  layers: [
    {
      id: "esri-satellite-bg",
      type: "background",
      paint: { "background-color": "#0b1324" },
    },
    {
      id: "esri-satellite-layer",
      type: "raster",
      source: "esri-satellite",
      paint: {
        "raster-brightness-max": 0.94,
        "raster-saturation": -0.08,
      },
    },
  ],
};

function statusColor(status) {
  return (
    {
      Resolved: "#10B981",
      Escalated: "#EF4444",
      PendingVerification: "#F59E0B",
      Reopened: "#F97316",
      InProgress: "#38BDF8",
      Acknowledged: "#0284C7",
      Dispatched: "#818CF8",
      ActionPlanReady: "#A855F7",
    }[status] || "#38BDF8"
  );
}

function escHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export class BlueprintMap {
  constructor(containerEl, onSelectIssue, onPickCoordinate, onDoubleClickIssue = null) {
    this.container = containerEl;
    this.onSelectIssue = onSelectIssue;
    this.onPickCoordinate = onPickCoordinate;
    this.onDoubleClickIssue = onDoubleClickIssue;
    this.wards = [];
    this.issues = [];
    this.selectedIssueId = null;
    this.pickedCoord = null;
    this.bounds = {
      minLat: 28.4435,
      maxLat: 28.4675,
      minLon: 77.0105,
      maxLon: 77.048,
    };
  }

  setData({ wards, issues, selectedIssueId, pickedCoord }) {
    if (wards) this.wards = wards;
    if (issues) this.issues = issues;
    if (selectedIssueId !== undefined) this.selectedIssueId = selectedIssueId;
    if (pickedCoord !== undefined) this.pickedCoord = pickedCoord;
    this.render();
  }

  project(lat, lon, width = 1000, height = 430) {
    const padX = 48;
    const padY = 30;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;
    const xRatio = (lon - this.bounds.minLon) / (this.bounds.maxLon - this.bounds.minLon);
    const yRatio = (this.bounds.maxLat - lat) / (this.bounds.maxLat - this.bounds.minLat);
    return { x: padX + xRatio * usableW, y: padY + yRatio * usableH };
  }

  unproject(svgX, svgY, width = 1000, height = 430) {
    const padX = 48;
    const padY = 30;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;
    const xRatio = Math.max(0, Math.min(1, (svgX - padX) / usableW));
    const yRatio = Math.max(0, Math.min(1, (svgY - padY) / usableH));
    const lon = this.bounds.minLon + xRatio * (this.bounds.maxLon - this.bounds.minLon);
    const lat = this.bounds.maxLat - yRatio * (this.bounds.maxLat - this.bounds.minLat);
    return { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };
  }

  render() {
    const W = 1000;
    const H = 430;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.style.display = "block";
    svg.style.cursor = "crosshair";

    const defs = document.createElementNS(ns, "defs");
    defs.innerHTML = `
      <pattern id="bpGrid" width="25" height="25" patternUnits="userSpaceOnUse">
        <path d="M 25 0 L 0 0 0 25" fill="none" stroke="rgba(56,189,248,0.08)" stroke-width="1"/>
      </pattern>
      <filter id="glowPin">
        <feDropShadow dx="0" dy="0" stdDeviation="3" flood-color="#38BDF8" flood-opacity="0.7"/>
      </filter>
    `;
    svg.appendChild(defs);

    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", W);
    bg.setAttribute("height", H);
    bg.setAttribute("fill", "#0B1324");
    svg.appendChild(bg);

    const gridRect = document.createElementNS(ns, "rect");
    gridRect.setAttribute("width", W);
    gridRect.setAttribute("height", H);
    gridRect.setAttribute("fill", "url(#bpGrid)");
    svg.appendChild(gridRect);

    this.wards.forEach((ward) => {
      const pts = ward.polygon.map(([la, lo]) => {
        const p = this.project(la, lo, W, H);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      });
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("points", pts.join(" "));
      poly.setAttribute("fill", ward.equity_multiplier > 1.25 ? "rgba(245,158,11,0.07)" : "rgba(2,132,199,0.09)");
      poly.setAttribute("stroke", "rgba(56,189,248,0.38)");
      poly.setAttribute("stroke-width", "1.4");
      poly.setAttribute("stroke-dasharray", "6 4");
      svg.appendChild(poly);

      const maxLat = Math.max(...ward.polygon.map(([la]) => la));
      const minLon = Math.min(...ward.polygon.map(([, lo]) => lo));
      const corner = this.project(maxLat, minLon, W, H);
      const lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", corner.x + 10);
      lbl.setAttribute("y", corner.y + 15);
      lbl.setAttribute("text-anchor", "start");
      lbl.setAttribute("fill", ward.equity_multiplier > 1.25 ? "rgba(251,191,36,0.9)" : "rgba(148,163,184,0.85)");
      lbl.setAttribute("font-size", "10.5");
      lbl.setAttribute("font-weight", "700");
      lbl.textContent = `${ward.code} • Eq ×${ward.equity_multiplier.toFixed(2)}`;
      svg.appendChild(lbl);
    });

    this.issues.forEach((issue) => {
      const p = this.project(issue.lat, issue.lon, W, H);
      const isSelected = issue.id === this.selectedIssueId;
      const color = statusColor(issue.status);
      const radius = Math.min(20, 10 + Math.sqrt(issue.report_count) * 2.1);

      const g = document.createElementNS(ns, "g");
      g.style.cursor = "pointer";
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onSelectIssue?.(issue.id);
      });

      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onSelectIssue?.(issue.id);
      });
      g.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        this.onDoubleClickIssue?.(issue, { x: ev.clientX, y: ev.clientY });
      });

      const circle = document.createElementNS(ns, "circle");
      circle.setAttribute("cx", p.x);
      circle.setAttribute("cy", p.y);
      circle.setAttribute("r", radius);
      circle.setAttribute("fill", color);
      circle.setAttribute("stroke", isSelected ? "#FFFFFF" : "#0F172A");
      circle.setAttribute("stroke-width", "2.4");
      if (isSelected) circle.setAttribute("filter", "url(#glowPin)");
      g.appendChild(circle);

      const countTxt = document.createElementNS(ns, "text");
      countTxt.setAttribute("x", p.x);
      countTxt.setAttribute("y", p.y + 4);
      countTxt.setAttribute("text-anchor", "middle");
      countTxt.setAttribute("fill", "#0F172A");
      countTxt.setAttribute("font-size", "10");
      countTxt.setAttribute("font-weight", "800");
      countTxt.textContent = String(issue.report_count);
      g.appendChild(countTxt);

      const labelText = `${issue.issue_code} (${issue.status})`;
      const tagW = Math.max(92, labelText.length * 6.2 + 12);
      const labelY = isSelected ? p.y + radius + 16 : p.y - radius - 8;
      const tagBg = document.createElementNS(ns, "rect");
      tagBg.setAttribute("x", p.x - tagW / 2);
      tagBg.setAttribute("y", labelY - 11);
      tagBg.setAttribute("width", tagW);
      tagBg.setAttribute("height", 15);
      tagBg.setAttribute("rx", 4);
      tagBg.setAttribute("fill", "rgba(11,19,36,0.88)");
      tagBg.setAttribute("stroke", isSelected ? "#38BDF8" : "rgba(51,65,85,0.8)");
      tagBg.setAttribute("stroke-width", "0.8");
      g.appendChild(tagBg);

      const codeTag = document.createElementNS(ns, "text");
      codeTag.setAttribute("x", p.x);
      codeTag.setAttribute("y", labelY);
      codeTag.setAttribute("text-anchor", "middle");
      codeTag.setAttribute("fill", isSelected ? "#FFFFFF" : "#E2E8F0");
      codeTag.setAttribute("font-size", "10");
      codeTag.setAttribute("font-weight", "800");
      codeTag.textContent = labelText;
      g.appendChild(codeTag);

      svg.appendChild(g);
    });

    if (this.pickedCoord) {
      const pp = this.project(this.pickedCoord.lat, this.pickedCoord.lon, W, H);
      const pin = document.createElementNS(ns, "circle");
      pin.setAttribute("cx", pp.x);
      pin.setAttribute("cy", pp.y);
      pin.setAttribute("r", "6");
      pin.setAttribute("fill", "#F59E0B");
      pin.setAttribute("stroke", "#FFFFFF");
      pin.setAttribute("stroke-width", "2");
      svg.appendChild(pin);
    }

    svg.addEventListener("click", (ev) => {
      if (!this.onPickCoordinate) return;
      const rect = svg.getBoundingClientRect();
      const sx = ((ev.clientX - rect.left) / rect.width) * W;
      const sy = ((ev.clientY - rect.top) / rect.height) * H;
      this.onPickCoordinate(this.unproject(sx, sy, W, H));
    });

    this.container.innerHTML = "";
    this.container.appendChild(svg);
  }
}

export class HybridCivicMap {
  constructor({ libreContainer, blueprintContainer, hudContainer, onSelectIssue, onPickCoordinate, onDoubleClickIssue, onModeChange }) {
    this.libreContainer = libreContainer;
    this.blueprintContainer = blueprintContainer;
    this.hudContainer = hudContainer;
    this.onSelectIssue = onSelectIssue;
    this.onPickCoordinate = onPickCoordinate;
    this.onDoubleClickIssue = onDoubleClickIssue;
    this.onModeChange = onModeChange;

    this.blueprint = new BlueprintMap(blueprintContainer, onSelectIssue, onPickCoordinate, onDoubleClickIssue);
    this.mode = "3d-streets";
    this.currentPitch = 54;
    this.wards = [];
    this.issues = [];
    this.selectedIssueId = null;
    this.pickedCoord = null;
    this.glMap = null;
    this.glReady = false;
    this.cachedProtomapsSource = null;
    this.issueMarkers = [];
    this.poiMarkers = [];
    this.pickedMarker = null;

    this._initMapLibre();
  }

  _injectVoyager3DLayer() {
    if (!this.glMap || this.mode !== "3d-streets") return;
    if (!this.glMap.getSource("protomaps")) return;
    this.cachedProtomapsSource = this.glMap.getStyle()?.sources?.protomaps || this.cachedProtomapsSource;
    if (this.glMap.getLayer("civic-3d-buildings")) return;

    const firstSymbol = this.glMap.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
    this.glMap.addLayer(
      {
        id: "civic-3d-buildings",
        type: "fill-extrusion",
        source: "protomaps",
        "source-layer": "buildings",
        minzoom: 13.0,
        paint: {
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "height"], 14],
            0,
            "#D6DFE8",
            25,
            "#B7C6D7",
            60,
            "#94A3B8",
          ],
          "fill-extrusion-height": ["coalesce", ["get", "height"], 14],
          "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
          "fill-extrusion-opacity": 0.88,
        },
      },
      firstSymbol
    );
  }

  _initMapLibre() {
    if (typeof window.maplibregl === "undefined") {
      this._activateFallback("blueprint");
      return;
    }

    try {
      this.glMap = new window.maplibregl.Map({
        container: this.libreContainer,
        style: CARTO_VOYAGER_STYLE_URL,
        center: [77.0285, 28.4562],
        zoom: 14.22,
        pitch: this.currentPitch,
        bearing: -14,
        maxPitch: 85,
        antialias: true,
      });

      this.glMap.addControl(new window.maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

      this.glMap.on("style.load", () => {
        this.glReady = true;
        this._injectVoyager3DLayer();
        this._syncWardPolygonsToGL();
        this._syncMarkersToGL();
      });

      this.glMap.on("click", (ev) => {
        if (ev.originalEvent?.target?.closest(".cl-marker")) return;
        const coord = {
          lat: Number(ev.lngLat.lat.toFixed(5)),
          lon: Number(ev.lngLat.lng.toFixed(5)),
        };
        this.onPickCoordinate?.(coord);
      });
    } catch {
      this._activateFallback("blueprint");
    }
  }

  _activateFallback(mode) {
    this.mode = mode;
    this.libreContainer.style.display = "none";
    this.blueprintContainer.style.display = "block";
    if (this.hudContainer) this.hudContainer.style.display = "none";
    this.blueprint.setData({
      wards: this.wards,
      issues: this.issues,
      selectedIssueId: this.selectedIssueId,
      pickedCoord: this.pickedCoord,
    });
    this.onModeChange?.(mode);
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === "blueprint" || !this.glMap) {
      this._activateFallback("blueprint");
      return;
    }

    this.blueprintContainer.style.display = "none";
    this.libreContainer.style.display = "block";
    if (this.hudContainer) this.hudContainer.style.display = "flex";
    this.glReady = false;
    this.glMap.setStyle(mode === "satellite" ? SATELLITE_STYLE : CARTO_VOYAGER_STYLE_URL);
    this.glMap.resize();
    this.onModeChange?.(mode);
  }

  setData({ wards, issues, selectedIssueId, pickedCoord }) {
    if (wards) this.wards = wards;
    if (issues) this.issues = issues;
    if (selectedIssueId !== undefined) this.selectedIssueId = selectedIssueId;
    if (pickedCoord !== undefined) this.pickedCoord = pickedCoord;

    if (this.mode === "blueprint" || !this.glMap) {
      this.blueprint.setData({ wards, issues, selectedIssueId, pickedCoord });
      return;
    }

    if (this.glReady) {
      this._syncWardPolygonsToGL();
      this._syncMarkersToGL();
    }
  }

  togglePitch() {
    if (!this.glMap || this.mode === "blueprint") return 0;
    this.currentPitch = this.currentPitch > 10 ? 0 : 54;
    this.glMap.easeTo({ pitch: this.currentPitch, duration: 550 });
    return this.currentPitch;
  }

  orbit(deltaDeg = 45) {
    if (!this.glMap || this.mode === "blueprint") return;
    this.glMap.easeTo({ bearing: this.glMap.getBearing() + deltaDeg, duration: 500 });
  }

  focusIssue(issue) {
    if (!issue || !this.glMap || this.mode === "blueprint") return;
    this.currentPitch = Math.max(this.currentPitch, 54);
    this.glMap.flyTo({
      center: [issue.lon, issue.lat],
      zoom: 16.05,
      pitch: this.currentPitch,
      speed: 1.25,
      essential: true,
    });
  }

  resetOverview() {
    if (!this.glMap || this.mode === "blueprint") return;
    this.currentPitch = 52;
    this.glMap.flyTo({
      center: [77.0285, 28.4562],
      zoom: 14.08,
      pitch: 52,
      bearing: -14,
      speed: 1.15,
      essential: true,
    });
  }

  toggleFullscreen(panelEl) {
    if (!panelEl) return false;
    const isNowFull = panelEl.classList.toggle("is-fullscreen");
    if (isNowFull && panelEl.requestFullscreen) {
      panelEl.requestFullscreen().catch(() => {});
    } else if (!isNowFull && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setTimeout(() => this.glMap?.resize(), 120);
    return isNowFull;
  }

  _syncWardPolygonsToGL() {
    if (!this.glMap || !this.glReady || !this.wards.length) return;

    try {
      if (this.mode === "satellite" && this.cachedProtomapsSource && !this.glMap.getSource("protomaps-sat3d")) {
        this.glMap.addSource("protomaps-sat3d", this.cachedProtomapsSource);
        this.glMap.addLayer({
          id: "satellite-buildings-3d",
          type: "fill-extrusion",
          source: "protomaps-sat3d",
          "source-layer": "buildings",
          minzoom: 13.5,
          paint: {
            "fill-extrusion-color": "rgba(56, 189, 248, 0.65)",
            "fill-extrusion-height": ["coalesce", ["get", "height"], 14],
            "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
            "fill-extrusion-opacity": 0.42,
          },
        });
      }
    } catch {
      // Layer customization optional across dynamic styles
    }

    const features = this.wards.map((w) => {
      const ring = w.polygon.map(([la, lo]) => [lo, la]);
      ring.push(ring[0]);
      return {
        type: "Feature",
        properties: {
          id: w.id,
          code: w.code,
          label: `${w.code} • Eq ×${w.equity_multiplier.toFixed(2)}`,
          fillColor: w.equity_multiplier > 1.25 ? "#F59E0B" : "#0284C7",
        },
        geometry: { type: "Polygon", coordinates: [ring] },
      };
    });

    const fc = { type: "FeatureCollection", features };
    const existing = this.glMap.getSource("civicloop-wards");
    if (existing) {
      existing.setData(fc);
      return;
    }

    this.glMap.addSource("civicloop-wards", { type: "geojson", data: fc });

    // Place ward fills beneath 3D building extrusions when available
    const layers = this.glMap.getStyle()?.layers || [];
    const buildingLayer = layers.find((l) => l.id === "building-3d" || l.type === "fill-extrusion");
    const beforeId = buildingLayer ? buildingLayer.id : undefined;

    this.glMap.addLayer(
      {
        id: "civicloop-ward-fill",
        type: "fill",
        source: "civicloop-wards",
        paint: {
          "fill-color": ["get", "fillColor"],
          "fill-opacity": this.mode === "satellite" ? 0.16 : 0.10,
        },
      },
      beforeId
    );

    this.glMap.addLayer({
      id: "civicloop-ward-line",
      type: "line",
      source: "civicloop-wards",
      paint: {
        "line-color": this.mode === "satellite" ? "#38BDF8" : "#0284C7",
        "line-width": this.mode === "satellite" ? 2.5 : 2,
        "line-dasharray": [3, 2],
      },
    });
    try {
      this.glMap.setLight({
        anchor: "viewport",
        color: "#ffffff",
        intensity: 0.48,
        position: [1.15, 210, 32],
      });
    } catch {
      // Optional directional shading
    }
  }

  _syncMarkersToGL() {
    if (!this.glMap || !this.glReady) return;

    this.issueMarkers.forEach((m) => m.remove());
    this.issueMarkers = [];
    this.poiMarkers.forEach((m) => m.remove());
    this.poiMarkers = [];

    // Sensitive POIs (clean diamond nodes with hover title so they never overlap issue badges)
    this.wards.forEach((w) => {
      (w.sensitive_pois || []).forEach((poi) => {
        const el = document.createElement("div");
        el.className = "cl-poi-pin";
        el.title = `Sensitive Zone: ${poi.name}`;
        const marker = new window.maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([poi.lon, poi.lat])
          .addTo(this.glMap);
        this.poiMarkers.push(marker);
      });
    });

    // Master Issue Markers
    this.issues.forEach((issue) => {
      const isSelected = issue.id === this.selectedIssueId;
      const color = statusColor(issue.status);

      const el = document.createElement("div");
      el.className = `cl-marker ${isSelected ? "selected" : ""}`;
      el.innerHTML = `
        <div class="cl-marker-tag">${escHtml(issue.issue_code)} &bull; ${escHtml(issue.status)}</div>
        <div class="cl-marker-dot" style="background:${color};">${issue.report_count}</div>
      `;

      const popup = new window.maplibregl.Popup({ offset: 28, closeButton: false }).setHTML(`
        <strong>${escHtml(issue.issue_code)}</strong> &bull; ${escHtml(issue.status)}<br/>
        <div style="margin:3px 0;font-weight:600;">${escHtml(issue.title)}</div>
        <div style="color:#94A3B8;font-size:0.72rem;">${issue.report_count} reports &bull; Eq Priority ${issue.equity_calibrated_priority.toFixed(2)}</div>
      `);

      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onSelectIssue?.(issue.id);
        this.focusIssue(issue);
      });
      el.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        this.onDoubleClickIssue?.(issue, { x: ev.clientX, y: ev.clientY });
      });
      el.addEventListener("mouseenter", () => {
        if (!popup.isOpen()) marker.togglePopup();
      });
      el.addEventListener("mouseleave", () => {
        if (popup.isOpen()) marker.togglePopup();
      });

      const marker = new window.maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([issue.lon, issue.lat])
        .setPopup(popup)
        .addTo(this.glMap);
      this.issueMarkers.push(marker);
    });

    if (this.pickedMarker) {
      this.pickedMarker.remove();
      this.pickedMarker = null;
    }
    if (this.pickedCoord) {
      const pinEl = document.createElement("div");
      pinEl.style.cssText =
        "width:16px;height:16px;border-radius:50%;background:#F59E0B;border:3px solid #FFFFFF;box-shadow:0 2px 10px rgba(0,0,0,0.6);";
      this.pickedMarker = new window.maplibregl.Marker({ element: pinEl })
        .setLngLat([this.pickedCoord.lon, this.pickedCoord.lat])
        .addTo(this.glMap);
    }
  }
}
