/**
 * Spatial Apple-Maps-like MapLibre GL JS controller with 3D OSM extruded buildings,
 * fullscreen toggle, click-to-drop-pin, and double-click issue quick menu.
 */

import { showToast, statusColor } from "./api_client.js";

const DEFAULT_CENTER = [77.0266, 28.4595];

export class SpatialGlassMap {
  constructor({
    containerId,
    stageId,
    onSelectIssue,
    onInspectIssue,
    onPickLocation,
  }) {
    this.containerId = containerId;
    this.stageEl = document.getElementById(stageId);
    this.onSelectIssue = onSelectIssue || (() => {});
    this.onInspectIssue = onInspectIssue || (() => {});
    this.onPickLocation = onPickLocation || null;
    this.map = null;
    this.markers = [];
    this.draftPin = null;
    this.issuesById = new Map();
    this.selectedId = null;
    this.contextIssue = null;
    this.pickMode = false;
    this.init();
  }

  init() {
    if (!window.maplibregl) {
      showToast("Map library still loading...");
      return;
    }
    const style = {
      version: 8,
      sources: {
        osm: {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© OpenStreetMap contributors",
        },
        openfreemap: {
          type: "vector",
          url: "https://tiles.openfreemap.org/planet",
        },
      },
      layers: [
        { id: "osm-base", type: "raster", source: "osm", paint: { "raster-saturation": -0.15 } },
        {
          id: "3d-buildings",
          source: "openfreemap",
          "source-layer": "building",
          type: "fill-extrusion",
          minzoom: 14,
          paint: {
            "fill-extrusion-color": "#cbd5e1",
            "fill-extrusion-height": ["coalesce", ["get", "render_height"], 12],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
            "fill-extrusion-opacity": 0.55,
          },
        },
      ],
    };

    try {
      this.map = new maplibregl.Map({
        container: this.containerId,
        style,
        center: DEFAULT_CENTER,
        zoom: 14.2,
        pitch: 46,
        bearing: -16,
        antialias: true,
      });
    } catch {
      this.map = new maplibregl.Map({
        container: this.containerId,
        style: {
          version: 8,
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
            },
          },
          layers: [{ id: "osm-base", type: "raster", source: "osm" }],
        },
        center: DEFAULT_CENTER,
        zoom: 14,
      });
    }

    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

    this.map.on("click", (e) => {
      this.hideContextMenu();
      if (this.pickMode && this.onPickLocation) {
        this.setDraftPin(e.lngLat.lat, e.lngLat.lng);
        this.onPickLocation(e.lngLat.lat, e.lngLat.lng);
      }
    });

    this.map.on("error", () => {
      // Quietly handle external vector tile hiccups while preserving raster OSM layer
    });
  }

  setPickMode(enabled) {
    this.pickMode = Boolean(enabled);
    if (this.map && this.map.getCanvas()) {
      this.map.getCanvas().style.cursor = this.pickMode ? "crosshair" : "";
    }
  }

  setDraftPin(lat, lon) {
    if (!this.map) return;
    if (this.draftPin) this.draftPin.remove();
    const el = document.createElement("div");
    el.className = "cl-pin-wrap";
    el.innerHTML = `<div class="cl-pin" style="background:#007AFF;"><span class="dot" style="background:#fff;"></span>Pinned Location</div>`;
    this.draftPin = new maplibregl.Marker({ element: el, anchor: "bottom" })
      .setLngLat([lon, lat])
      .addTo(this.map);
    this.flyTo(lat, lon, 16);
  }

  clearDraftPin() {
    if (this.draftPin) {
      this.draftPin.remove();
      this.draftPin = null;
    }
  }

  flyTo(lat, lon, zoom = 15.8) {
    if (!this.map) return;
    this.map.flyTo({ center: [lon, lat], zoom, pitch: 52, duration: 750 });
  }

  toggleFullscreen() {
    if (!this.stageEl) return false;
    const active = this.stageEl.classList.toggle("is-fullscreen");
    setTimeout(() => { if (this.map) this.map.resize(); }, 80);
    return active;
  }

  toggle3DPitch() {
    if (!this.map) return;
    const cur = this.map.getPitch();
    this.map.easeTo({ pitch: cur > 20 ? 0 : 52, duration: 500 });
  }

  setIssues(issues, selectedId = null) {
    this.selectedId = selectedId;
    this.issuesById.clear();
    for (const m of this.markers) m.remove();
    this.markers = [];
    if (!this.map) return;

    const bounds = new maplibregl.LngLatBounds();
    let count = 0;

    for (const issue of issues) {
      this.issuesById.set(issue.id, issue);
      const el = document.createElement("div");
      el.className = "cl-pin-wrap";
      const col = statusColor(issue.status);
      el.innerHTML = `<div class="cl-pin ${issue.id === selectedId ? "selected" : ""}">
        <span class="dot" style="background:${col};"></span>${issue.issue_code}
      </div>`;

      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.hideContextMenu();
        this.selectedId = issue.id;
        this.flyTo(issue.lat, issue.lon, 15.8);
        this.onSelectIssue(issue);
      });

      el.addEventListener("dblclick", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openContextMenu(issue, ev);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([issue.lon, issue.lat])
        .addTo(this.map);
      this.markers.push(marker);
      bounds.extend([issue.lon, issue.lat]);
      count += 1;
    }

    if (count > 0 && !selectedId) {
      try {
        this.map.fitBounds(bounds, { padding: 70, maxZoom: 15.2, duration: 600 });
      } catch {}
    }
  }

  openContextMenu(issue, pointerEvent) {
    if (!this.stageEl) return;
    let menu = this.stageEl.querySelector(".map-context-menu");
    if (!menu) return;
    this.contextIssue = issue;
    const rect = this.stageEl.getBoundingClientRect();
    const x = Math.min(rect.width - 255, Math.max(12, pointerEvent.clientX - rect.left));
    const y = Math.min(rect.height - 200, Math.max(54, pointerEvent.clientY - rect.top));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.classList.add("open");
  }

  hideContextMenu() {
    if (!this.stageEl) return;
    const menu = this.stageEl.querySelector(".map-context-menu");
    if (menu) menu.classList.remove("open");
  }

  bindContextMenuActions() {
    if (!this.stageEl) return;
    const menu = this.stageEl.querySelector(".map-context-menu");
    if (!menu) return;
    menu.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("[data-ctx-action]");
      if (!btn || !this.contextIssue) return;
      const action = btn.dataset.ctxAction;
      const issue = this.contextIssue;
      this.hideContextMenu();
      if (action === "directions") {
        window.open(`https://www.google.com/maps/dir/?api=1&destination=${issue.lat},${issue.lon}`, "_blank", "noopener");
      } else if (action === "profile" || action === "split") {
        this.flyTo(issue.lat, issue.lon, 17.2);
        this.onInspectIssue(issue, action === "split");
      } else if (action === "copy") {
        const coords = `${issue.lat.toFixed(6)}, ${issue.lon.toFixed(6)}`;
        try {
          await navigator.clipboard.writeText(coords);
          showToast(`Copied coordinates: ${coords}`);
        } catch {
          showToast(`Coordinates: ${coords}`);
        }
      }
    });
  }
}
