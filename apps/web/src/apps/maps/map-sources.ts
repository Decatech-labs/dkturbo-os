const ign = '<a href="https://www.ign.es/web/ide-area-nodo-ide-ign">© IGN España</a>';
const kvp = (url: string, layer: string, style = 'default') =>
  `${url}?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile&LAYER=${layer}&STYLE=${style}&FORMAT=image%2Fjpeg&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;

export const mapSources = {
  streets: {
    name: 'Calles y caminos',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    zoom: 19,
  },
  topo: {
    name: 'Topográfico IGN',
    url: kvp('https://www.ign.es/wmts/mapa-raster', 'MTN'),
    attribution: ign,
    zoom: 20,
  },
  photo: {
    name: 'Ortofoto PNOA',
    url: kvp('https://www.ign.es/wmts/pnoa-ma', 'OI.OrthoimageCoverage'),
    attribution:
      '<a href="https://pnoa.ign.es/pnoa-imagen/visualizadores-y-servicios-web">© PNOA · IGN España</a>',
    zoom: 20,
  },
  world: {
    name: 'Atlas local · Natural Earth',
    url: null,
    attribution: '<a href="https://www.naturalearthdata.com/about/terms-of-use/">Natural Earth</a>',
    zoom: 7,
  },
  terrain: {
    name: 'Relieve IDEE',
    url: kvp('https://servicios.idee.es/wmts/mdt', 'Relieve', 'Default'),
    attribution: '<a href="https://www.ign.es/web/ide-area-nodo-ide-ign">© IDEE · IGN España</a>',
    zoom: 20,
  },
} as const;
export type MapSource = keyof typeof mapSources;

export const regions = {
  Spain: { lat: 40.3, lon: -3.5, zoom: 6 },
  Aragon: { lat: 41.45, lon: -0.75, zoom: 8 },
  Valencia: { lat: 39.46, lon: -0.4, zoom: 8 },
};
