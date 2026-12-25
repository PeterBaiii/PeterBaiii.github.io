// Background orrery: a slow solar system (Pluto included) drawn behind the
// page, plus a button that hides the page to show the whole background, which
// can then be dragged to look at it from another side.
// Shown in the margins on desktop; a single still frame under
// prefers-reduced-motion.
//
// Three stacked canvases: "haze" (the Milky Way's glow, coarse, scaled up by
// the browser) and "sky" (faint stars, orbits) are drawn again only when the
// view changes; the one in the page holds what moves.
(function () {
  var canvas = document.querySelector('.cosmos');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var haze = canvas.cloneNode(false), hazeCtx = haze.getContext('2d');
  var sky = canvas.cloneNode(false), skyCtx = sky.getContext('2d');
  canvas.parentNode.insertBefore(haze, canvas);
  canvas.parentNode.insertBefore(sky, canvas);
  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var TAU = Math.PI * 2;
  // Theme colors, read from the --cosmos-* properties in style.css.
  var STAR = '255, 255, 255', ORBIT = 'rgba(84, 118, 142, 0.24)', LABEL = 'rgba(41, 62, 82, 0.8)';
  var STAR_COOL = '236, 246, 255', STAR_WARM = '255, 243, 220', CORONA = '252, 214, 146', ROCK = '160, 138, 112', SUN_TINT = '255, 214, 138';
  var STAR_STRENGTH = 3, GLOW = 0.6, HAZE = 0.75, LIGHT = 1.18, NIGHT = 0.58, GILD = 0.7;
  var EARTH_PERIOD = 40; // seconds per displayed orbit of Earth
  var EARTH_DAY = 16; // seconds per displayed turn of Earth

  // Deliberately not to scale: orbit radius grows with sqrt(au), periods with
  // period^0.35, and sizes are exaggerated, but every planet still differs.
  // au: orbit radius in AU; period in years; size in px at scale 1.
  // day: rotation in Earth days (negative: backwards); lean: tilt of the axis
  // on screen, in radians; surface: how to paint it, see SURFACES.
  // moons: orbit in planet radii, period in days, size in px at scale 1.
  var PLANETS = [
    { name: 'Mercury', au: 0.39, period: 0.24, size: 3.5, color: '#a39e97', day: 58.6, lean: 0 },
    { name: 'Venus', au: 0.72, period: 0.62, size: 5.5, color: '#d6b98c', day: -243, lean: 0.05 },
    { name: 'Earth', au: 1, period: 1, size: 6, color: '#5b8db0', day: 1, lean: 0.41, air: '150, 200, 240',
      moons: [{ orbit: 2.3, period: 27.3, size: 1.3, color: '#b9b4ab' }] },
    { name: 'Mars', au: 1.52, period: 1.88, size: 4.5, color: '#c27c5b', day: 1.03, lean: 0.44 },
    { name: 'Jupiter', au: 5.2, period: 11.86, size: 14, color: '#c9a27e', day: 0.41, lean: 0.05,
      moons: [
        { orbit: 1.45, period: 1.77, size: 0.9, color: '#d8c27a' }, // Io
        { orbit: 1.8, period: 3.55, size: 0.8, color: '#cfc4b2' }, // Europa
        { orbit: 2.3, period: 7.15, size: 1.2, color: '#a99c8b' }, // Ganymede
        { orbit: 3, period: 16.7, size: 1.1, color: '#8d8377' } // Callisto
      ] },
    { name: 'Saturn', au: 9.58, period: 29.46, size: 12, color: '#d4bd8c', day: 0.44, lean: -0.35, ring: true,
      moons: [{ orbit: 2.9, period: 15.9, size: 1.2, color: '#d0a35e' }] }, // Titan
    { name: 'Uranus', au: 19.2, period: 84, size: 9, color: '#8ec1c7', day: 0.72, lean: 1.7 },
    { name: 'Neptune', au: 30.1, period: 164.8, size: 8.5, color: '#4f72a8', day: 0.67, lean: 0.49 },
    // Eccentric orbit whose perihelion falls inside Neptune's; its direction
    // is set in layout().
    { name: 'Pluto', au: 39.5, period: 248, size: 2.8, color: '#b5a596', day: 6.39, lean: 2.1, e: 0.25 }
  ];
  var SUN = { name: 'Sun', size: 18, color: '#e2b25e', day: 25, lean: 0.13 };
  PLANETS.forEach(function (p, i) {
    p.speed = TAU / (EARTH_PERIOD * Math.pow(p.period, 0.35));
    p.phase = i * 2.4; // spread the planets out
  });
  PLANETS.concat(SUN).forEach(function (p) {
    p.spin = TAU / (EARTH_DAY * Math.pow(Math.abs(p.day), 0.35)) * (p.day < 0 ? -1 : 1);
  });

  /* ---------- Random numbers, noise, colors ---------- */

  // Fixed seeds so the sky is identical on every page.
  function seeded(seed) {
    return function () {
      seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var LATTICE = new Float32Array(4096);
  (function () {
    var random = seeded(7);
    for (var i = 0; i < LATTICE.length; i++) LATTICE[i] = random();
  })();
  function lattice(x, y, z) {
    return LATTICE[(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 7 & 4095];
  }

  // Smooth 3D noise in 0..1, and the usual sum of octaves of it.
  function noise(x, y, z) {
    var X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z;
    x *= x * (3 - 2 * x); y *= y * (3 - 2 * y); z *= z * (3 - 2 * z);
    function row(j, k) {
      var a = lattice(X, Y + j, Z + k);
      return a + (lattice(X + 1, Y + j, Z + k) - a) * x;
    }
    var near = row(0, 0), far = row(0, 1);
    near += (row(1, 0) - near) * y;
    far += (row(1, 1) - far) * y;
    return near + (far - near) * z;
  }
  function fbm(x, y, z, octaves) {
    var sum = 0, weight = 0.5, total = 0;
    for (var i = 0; i < octaves; i++) {
      sum += weight * noise(x, y, z);
      total += weight;
      weight /= 2;
      x = x * 2 + 17.3; y = y * 2 + 5.1; z = z * 2 + 9.7;
    }
    return sum / total;
  }

  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smooth(from, to, v) {
    v = clamp((v - from) / (to - from));
    return v * v * (3 - 2 * v);
  }
  function hex(color) {
    var n = parseInt(color.slice(1), 16);
    return [n >> 16, n >> 8 & 255, n & 255];
  }
  function channels(color) { return color.split(',').map(Number); } // "r, g, b"
  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function onSphere(angle, z) {
    var flat = Math.sqrt(1 - z * z);
    return [flat * Math.cos(angle), flat * Math.sin(angle), z];
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /* ---------- Planet surfaces ---------- */

  // Coastlines, roughly: longitude, latitude pairs in degrees.
  var LAND = [
    [-168, 66, -156, 71, -125, 70, -95, 72, -82, 68, -78, 62, -64, 60, -56, 52, -66, 45, -75, 38, -81, 31, -81, 25,
      -90, 30, -97, 26, -96, 19, -88, 21, -84, 10, -78, 8, -92, 15, -106, 22, -114, 30, -124, 41, -125, 49, -135, 58,
      -152, 59, -165, 60], // North America
    [-55, 82, -20, 81, -22, 70, -44, 60, -54, 68, -68, 77], // Greenland
    [-78, 8, -62, 10, -50, 1, -35, -6, -39, -18, -48, -27, -58, -37, -66, -45, -70, -54, -74, -48, -71, -30, -76, -14,
      -81, -5], // South America
    [-6, 35, 10, 37, 20, 32, 32, 31, 38, 18, 44, 11, 51, 11, 40, -4, 40, -16, 33, -27, 20, -35, 12, -18, 9, -1, 8, 4,
      -8, 5, -17, 14, -14, 26], // Africa
    [-9, 37, -9, 43, -1, 44, -4, 48, 8, 54, 12, 56, 6, 60, 15, 69, 28, 71, 42, 67, 68, 69, 80, 73, 105, 78, 140, 73,
      180, 69, 170, 60, 162, 58, 156, 51, 158, 61, 140, 57, 135, 45, 127, 37, 121, 39, 121, 30, 110, 20, 106, 10,
      103, 2, 99, 8, 97, 17, 90, 22, 80, 13, 77, 8, 72, 20, 60, 25, 57, 18, 44, 12, 35, 29, 36, 36, 27, 37, 22, 38,
      14, 45, 17, 39, 8, 44, 0, 39], // Eurasia
    [114, -22, 122, -18, 131, -12, 137, -15, 142, -11, 146, -19, 153, -27, 150, -37, 140, -38, 131, -32, 116, -34],
    [131, -1, 141, -3, 150, -10, 140, -8], [109, 1, 117, 7, 118, 0, 114, -4], [96, 5, 106, -5, 102, -4], // Oceania
    [130, 32, 141, 41, 143, 43, 141, 36], [44, -24, 50, -14, 48, -25], [-5, 50, -5, 58, 1, 52] // Islands
  ];
  function isLand(lon, lat) {
    return LAND.some(function (shape) {
      var inside = false;
      for (var i = 0, j = shape.length - 2; i < shape.length; j = i, i += 2) {
        if (shape[i + 1] > lat !== shape[j + 1] > lat &&
          lon < (shape[j] - shape[i]) * (lat - shape[i + 1]) / (shape[j + 1] - shape[i + 1]) + shape[i]) inside = !inside;
      }
      return inside;
    });
  }

  // 1 inside an ellipse on the surface, fading to 0 at its edge (degrees).
  function spot(lon, lat, lon0, lat0, w, h) {
    var dx = (lon - lon0) / w, dy = (lat - lat0) / h;
    return 1 - smooth(0.6, 1.2, Math.sqrt(dx * dx + dy * dy));
  }
  // 1 between two latitudes, with soft edges.
  function belt(lat, from, to) {
    return smooth(from - 2.5, from + 2.5, lat) * (1 - smooth(to - 2.5, to + 2.5, lat));
  }

  // Color of each body at (lon, lat) in degrees, also given as a point on the
  // unit sphere; base is the planet's own color.
  var SURFACES = {
    Mercury: function (base, lon, lat, x, y, z) {
      var c = mix(mix(base, [92, 86, 80], 0.7), mix(base, [214, 208, 198], 0.6), smooth(0.3, 0.7, fbm(x * 3, y * 3, z * 3, 4)));
      return mix(c, [232, 227, 218], 0.7 * Math.max(spot(lon, lat, -35, 22, 12, 10), spot(lon, lat, 80, -30, 14, 12)));
    },
    Venus: function (base, lon, lat, x, y, z) {
      var swirl = fbm(x * 1.6, y * 1.6, z * 5 + 1.5 * Math.abs(z) + x, 4);
      return mix(mix(base, [176, 130, 78], 0.55), [244, 229, 196], smooth(0.28, 0.72, swirl));
    },
    Earth: function (base, lon, lat, x, y, z) {
      var c = mix(mix(base, [24, 62, 112], 0.75), base, fbm(x * 2, y * 2, z * 2, 2) * 0.5);
      if (isLand(lon, lat)) {
        var dry = Math.max(belt(lat, 14, 32) * smooth(-30, -10, lon) * (1 - smooth(60, 80, lon)), belt(lat, -32, -18) * smooth(100, 115, lon));
        c = mix([74, 112, 62], [122, 128, 84], smooth(35, 65, Math.abs(lat)));
        c = mix(c, [196, 164, 110], dry);
      }
      c = mix(c, [240, 245, 248], Math.max(smooth(70, 78, lat), smooth(64, 70, -lat)));
      return mix(c, [248, 250, 252], 0.85 * smooth(0.52, 0.72, fbm(x * 2.6 + 4, y * 2.6, z * 4.6, 4)));
    },
    Mars: function (base, lon, lat, x, y, z) {
      var c = mix(base, [222, 160, 112], 0.6 * fbm(x * 3, y * 3, z * 3, 3));
      c = mix(c, [98, 58, 46], 0.75 * smooth(0.5, 0.68, fbm(x * 1.9 + 3, y * 1.9, z * 2.6, 4)) * (1 - smooth(40, 60, Math.abs(lat))));
      return mix(c, [246, 240, 234], Math.max(smooth(74, 79, lat), smooth(78, 83, -lat)));
    },
    Jupiter: function (base, lon, lat, x, y, z) {
      var wavy = lat + 7 * (fbm(x * 3.5, y * 3.5, z * 9, 3) - 0.5);
      var dark = Math.max(belt(wavy, 7, 19), belt(wavy, -21, -8), 0.55 * belt(wavy, 25, 30), 0.6 * belt(wavy, -37, -30), 0.4 * belt(wavy, 38, 44));
      var c = mix(mix(base, [240, 226, 204], 0.7), mix(base, [138, 82, 52], 0.72), dark);
      c = mix(c, [142, 128, 118], 0.65 * smooth(46, 70, Math.abs(wavy)));
      c = mix(c, [246, 236, 220], 0.35 * smooth(0.55, 0.75, fbm(x * 5, y * 5, z * 22, 2)));
      c = mix(c, [240, 226, 204], 0.8 * spot(lon, lat, 60, -23, 21, 12));
      return mix(c, [186, 82, 52], 0.9 * spot(lon, lat, 60, -23, 15, 8)); // Great Red Spot
    },
    Saturn: function (base, lon, lat, x, y, z) {
      var wavy = lat + 2 * (noise(x * 3, y * 3, z * 9) - 0.5);
      var c = mix(mix(base, [240, 222, 178], 0.6), mix(base, [170, 134, 84], 0.6), 0.5 + 0.5 * Math.sin(wavy * 0.27 + 2 * Math.sin(wavy * 0.07)));
      return mix(c, [160, 142, 112], 0.6 * smooth(52, 80, Math.abs(lat)));
    },
    Uranus: function (base, lon, lat) {
      var c = mix(base, [196, 230, 232], 0.6 * smooth(25, 75, lat));
      return mix(c, [96, 158, 172], 0.35 * belt(lat, -30, 8));
    },
    Neptune: function (base, lon, lat, x, y, z) {
      var c = mix(mix(base, [48, 78, 146], 0.5), [112, 152, 212], 0.5 * fbm(x * 1.5, y * 1.5, z * 7, 3));
      c = mix(c, [32, 50, 98], 0.75 * spot(lon, lat, 20, -22, 22, 11)); // Great Dark Spot
      return mix(c, [236, 242, 250], 0.8 * smooth(0.6, 0.74, fbm(x * 2.4, y * 2.4, z * 14, 3)));
    },
    Pluto: function (base, lon, lat, x, y, z) {
      var c = mix(base, [206, 184, 158], fbm(x * 3, y * 3, z * 3, 3));
      c = mix(c, [84, 56, 44], 0.8 * belt(lat + 16 * noise(x * 3, y * 3, z * 3), -14, 10));
      return mix(c, [246, 236, 220], Math.max(spot(lon, lat, -14, 24, 24, 26), spot(lon, lat, 18, 22, 22, 24), spot(lon, lat, 2, 2, 22, 22)));
    },
    Sun: function (base, lon, lat, x, y, z) {
      var c = mix(base, [255, 236, 186], 0.3 + 0.35 * fbm(x * 9, y * 9, z * 9, 3));
      // Spots keep to two belts on either side of the equator.
      var spots = smooth(0.74, 0.86, noise(x * 6 + 8, y * 6, z * 6)) * belt(Math.abs(lat), 10, 30);
      return mix(c, [158, 92, 40], 0.7 * spots);
    }
  };

  var MAP_W = 128, MAP_H = 64;
  function paintMap(p) {
    var base = hex(p.color), paint = SURFACES[p.name];
    var map = new Uint8ClampedArray(MAP_W * MAP_H * 3);
    for (var j = 0, k = 0; j < MAP_H; j++) {
      var lat = (0.5 - (j + 0.5) / MAP_H) * Math.PI;
      for (var i = 0; i < MAP_W; i++, k += 3) {
        var lon = ((i + 0.5) / MAP_W - 0.5) * TAU;
        map.set(paint(base, lon * 360 / TAU, lat * 360 / TAU,
          Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)), k);
      }
    }
    return map;
  }

  /* ---------- Spheres ---------- */

  // Saturn's rings: opacity by distance from the center, in planet radii.
  var RING_OUTER = 2.27, RING_STEPS = 200; // steps per radius
  var RING = new Float32Array(3 * RING_STEPS);
  for (var n = 0; n < RING.length; n++) {
    var r = n / RING_STEPS;
    RING[n] = 0.28 * smooth(1.22, 1.3, r) * (1 - smooth(1.5, 1.54, r)) + // C ring
      (0.82 + 0.14 * Math.sin(r * 47)) * smooth(1.5, 1.56, r) * (1 - smooth(1.93, 1.96, r)) + // B ring
      0.66 * smooth(2.02, 2.05, r) * (1 - smooth(2.23, RING_OUTER, r)); // A ring, past the Cassini division
  }
  function ringOpacity(x, y, z) {
    return RING[Math.round(Math.sqrt(x * x + y * y + z * z) * RING_STEPS)] || 0;
  }

  // The part of a body's sprite that depends only on its size in device pixels:
  // each pixel as a point on the sphere, x right, y up, z towards the viewer.
  function buildSprite(p) {
    var radius = p.size * scale * dpr;
    if (p.sprite && p.sprite.radius === radius) return;
    var half = Math.ceil(radius * (p.ring ? RING_OUTER : p.air ? 1.2 : 1)) + 1, w = half * 2;
    var s = p.sprite = {
      radius: radius, w: w, canvas: makeCanvas(w, w), cover: new Float32Array(w * w),
      x: new Float32Array(w * w), y: new Float32Array(w * w), z: new Float32Array(w * w),
      row: new Uint16Array(w * w), lon: new Float32Array(w * w)
    };
    s.ctx = s.canvas.getContext('2d');
    s.image = s.ctx.createImageData(w, w);
    if (p.ring) s.ring = new Float32Array(w * w);
    for (var j = 0, k = 0; j < w; j++) {
      for (var i = 0; i < w; i++, k++) {
        var x = s.x[k] = (i + 0.5 - half) / radius, y = s.y[k] = (half - j - 0.5) / radius;
        s.cover[k] = clamp((1 - Math.sqrt(x * x + y * y)) * radius + 0.5);
        s.z[k] = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      }
    }
  }

  // The part that depends on the view: where each pixel falls on the map.
  function orientSprite(p) {
    var s = p.sprite, w = s.w;
    var axis = s.axis = toCamera(p.axis), u = s.u = toCamera(p.u), v = s.v = toCamera(p.v);
    // Rings seen edge-on would vanish; keep a sliver.
    if (p.ring && Math.abs(axis[2]) < 0.06) axis[2] = axis[2] < 0 ? -0.06 : 0.06;
    for (var k = 0; k < s.cover.length; k++) {
      var x = s.x[k], y = s.y[k], z = s.z[k];
      if (s.ring) {
        // Averaged down the pixel: the rings are thin when seen flat.
        var sum = 0;
        for (var n = -2; n <= 2; n++) {
          var yn = y + n / 5 / s.radius;
          sum += ringOpacity(x, yn, (x * axis[0] + yn * axis[1]) / axis[2]);
        }
        s.ring[k] = sum / 5;
      }
      if (!s.cover[k]) continue;
      var north = Math.max(-1, Math.min(1, x * axis[0] + y * axis[1] + z * axis[2]));
      s.row[k] = Math.min(MAP_H - 1, Math.floor((0.5 - Math.asin(north) / Math.PI) * MAP_H));
      s.lon[k] = (Math.atan2(x * v[0] + y * v[1] + z * v[2], x * u[0] + y * u[1] + z * u[2]) / TAU + 1) * MAP_W;
    }
  }

  // Draw a body's sprite, turned to time t. light: unit vector to the sun, or
  // null for the sun itself.
  function renderSprite(p, t, light) {
    var s = p.sprite, out = s.image.data, map = p.map;
    var turn = MAP_W - (p.spin * t / TAU % 1 + 1) % 1 * MAP_W;
    var ax = s.axis[0], ay = s.axis[1], az = s.axis[2];
    var tint = channels(SUN_TINT), air = p.air && channels(p.air), ringColor = p.ring && mix(hex(p.color), [206, 188, 156], 0.35);
    var lx = 0, ly = 0, lz = 0;
    if (light) {
      lx = light[0]; ly = light[1]; lz = light[2];
    }
    for (var k = 0, o = 0; k < s.cover.length; k++, o += 4) {
      var x = s.x[k], y = s.y[k], z = s.z[k], alpha = s.cover[k], r = 0, g = 0, b = 0;
      if (alpha) {
        var m = (s.row[k] * MAP_W + (Math.floor(s.lon[k] + turn) & (MAP_W - 1))) * 3;
        var shade;
        if (light) {
          var day = x * lx + y * ly + z * lz;
          day = Math.pow(clamp(day * 0.9 + 0.1), 0.7);
          shade = LIGHT * (NIGHT + (1 - NIGHT) * day) * (0.86 + 0.18 * z);
        } else {
          shade = 0.72 + 0.3 * Math.sqrt(z); // limb darkening
        }
        r = map[m] * shade;
        g = map[m + 1] * shade;
        b = map[m + 2] * shade * (light ? 1 : 0.8 + 0.2 * z);
        if (!light) {
          var rounded = 0.9 + 0.11 * Math.sqrt(z);
          r += (tint[0] * rounded - r) * GILD;
          g += (tint[1] * rounded - g) * GILD;
          b += (tint[2] * rounded - b) * GILD;
        }
        if (air) {
          var rim = 0.75 * Math.pow(1 - z, 2) * day;
          r += (air[0] - r) * rim;
          g += (air[1] - g) * rim;
          b += (air[2] - b) * rim;
        }
      }
      if (air && alpha < 1) {
        // Thin glow of the atmosphere just outside the lit edge.
        var d = Math.sqrt(x * x + y * y);
        var halo = 0.55 * clamp(1 - (d - 1) / 0.18) * clamp((x * lx + y * ly) / d + 0.35);
        halo *= 1 - alpha;
        if (halo > 0) {
          var sum = alpha + halo;
          r = (r * alpha + air[0] * halo) / sum;
          g = (g * alpha + air[1] * halo) / sum;
          b = (b * alpha + air[2] * halo) / sum;
          alpha = sum;
        }
      }
      if (s.ring && s.ring[k]) {
        // Neither the globe nor the rings cast a shadow on the other: at this
        // size it looks like a piece missing.
        var rz = -(x * ax + y * ay) / az, ring = s.ring[k];
        var over = rz > 0 ? ring : ring * (1 - alpha); // in front of, or behind, the globe
        var under = rz > 0 ? alpha * (1 - ring) : alpha;
        var both = over + under;
        r = (r * under + ringColor[0] * over) / both;
        g = (g * under + ringColor[1] * over) / both;
        b = (b * under + ringColor[2] * over) / both;
        alpha = both;
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = alpha * 255;
    }
    s.ctx.putImageData(s.image, 0, 0);
  }

  function drawSprite(p, x, y) {
    var size = p.sprite.w / p.sprite.radius * p.size * scale;
    ctx.drawImage(p.sprite.canvas, x - size / 2, y - size / 2, size, size);
  }

  /* ---------- Stars ---------- */

  // The brighter stars, which twinkle. Few are really bright, as in the sky;
  // tint runs from 0 (blue) to 4 (orange), white being the most common. The
  // first 160 have a place on the screen, in the view the page opens with; the
  // others are all around, for when the view is turned.
  var ON_SCREEN = 160, STARS = [];
  (function () {
    var random = seeded(20261108), more = seeded(1054);
    for (var i = 0; i < ON_SCREEN * 10; i++) {
      var star = {
        x: random(), y: random(),
        r: 0.5 + random() * 0.9,
        alpha: 0.12 + random() * 0.22,
        twinkle: 0.4 + random() * 1.2,
        phase: random() * TAU
      };
      star.bright = Math.pow(more(), 7);
      star.r = star.r * 0.75 + star.bright * 0.9;
      star.alpha += star.bright * 0.35;
      star.tint = Math.min(4, Math.floor((more() + more()) * 2.5));
      if (i >= ON_SCREEN) star.at = onSphere(star.x * TAU, star.y * 2 - 1);
      STARS.push(star);
    }
  })();

  // Rocks between Mars and Jupiter, leaving the Kirkwood gaps mostly empty.
  var ASTEROIDS = [];
  (function () {
    var random = seeded(1801);
    while (ASTEROIDS.length < 420) {
      var au = 2.1 + random() * 1.2;
      var gap = [2.5, 2.82, 2.95].some(function (g) { return Math.abs(au - g) < 0.03; });
      if (gap && random() < 0.85) continue;
      ASTEROIDS.push({
        au: au, phase: random() * TAU, speed: TAU / (EARTH_PERIOD * Math.pow(au, 1.5 * 0.35)),
        lift: (random() + random() - 1) * 0.06, // off the plane, as a share of the orbit
        r: 0.35 + 0.55 * Math.pow(random(), 3), alpha: 0.2 + random() * 0.4
      });
    }
  })();

  var TINTS = [], GLOWS = [];
  function readColors() {
    var style = getComputedStyle(root);
    function prop(name, fallback) {
      return style.getPropertyValue(name).trim() || fallback;
    }
    function number(name, fallback) {
      return parseFloat(prop(name, fallback)) || fallback;
    }
    STAR = prop('--cosmos-star', STAR);
    STAR_COOL = prop('--cosmos-star-cool', STAR_COOL);
    STAR_WARM = prop('--cosmos-star-warm', STAR_WARM);
    ORBIT = prop('--cosmos-orbit', ORBIT);
    LABEL = prop('--cosmos-label', LABEL);
    STAR_STRENGTH = number('--cosmos-star-strength', 3);
    GLOW = number('--cosmos-glow', 0.6);
    HAZE = number('--cosmos-haze', 0.75);
    CORONA = prop('--cosmos-corona', CORONA);
    ROCK = prop('--cosmos-rock', ROCK);
    SUN_TINT = prop('--cosmos-sun-tint', SUN_TINT);
    GILD = parseFloat(prop('--cosmos-sun-gild', GILD));
    LIGHT = number('--cosmos-light', 1.18);
    NIGHT = number('--cosmos-night', 0.58);
    TINTS = [0, 1, 2, 3, 4].map(function (i) {
      return mix(channels(STAR), channels(i < 2 ? STAR_COOL : STAR_WARM), [1, 0.5, 0, 0.5, 1][i]).map(Math.round).join(', ');
    });
    GLOWS = TINTS.map(makeGlow);
    corona = null;
  }

  // Halo with four faint spikes, for the brightest stars.
  function makeGlow(tint) {
    var size = 96, c = makeCanvas(size, size), g = c.getContext('2d'), mid = size / 2;
    function fill(x, y, w, h, stops) {
      var gradient = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
      stops.forEach(function (s) { gradient.addColorStop(s[0], 'rgba(' + tint + ', ' + s[1] + ')'); });
      g.fillStyle = gradient;
      g.fillRect(x, y, w, h);
    }
    fill(0, 0, size, size, [[0, 0.55], [0.12, 0.28], [0.3, 0.09], [0.6, 0.02], [1, 0]]);
    var spike = [[0, 0.8], [0.35, 0.3], [1, 0]];
    fill(0, mid - 0.75, size, 1.5, spike);
    fill(mid - 0.75, 0, 1.5, size, spike);
    return c;
  }

  /* ---------- Layout and view ---------- */

  var width = 0, height = 0, sunX = 0, sunY = 0, halfW = 1, halfH = 1, dpr = 1;
  var scale = 1, unit = 1, focal = 1, corona = null;
  var running = false, looping = false, lastFrame = 0;

  // The scene has x and y in the plane of the orbits and z to its north. We
  // look at the sun from an angle `pitch` above the plane, the scene being
  // turned by `yaw`. "home" is the pitch the page opens with, chosen so that
  // the orbits match the screen's shape. Past a right angle we have gone over
  // the top, and look from the other side.
  var LOWEST = 0.1, HIGHEST = Math.PI - LOWEST;
  var yaw = 0, pitch = 1, home = 1;
  var cosYaw = 1, sinYaw = 0, tilt = 1, cosPitch = 0; // tilt: sine of the pitch

  // From the scene to x right, y up, z towards the viewer, and back (yaw 0).
  function toCamera(p) {
    var far = p[0] * sinYaw + p[1] * cosYaw;
    return [p[0] * cosYaw - p[1] * sinYaw, far * tilt + p[2] * cosPitch, p[2] * tilt - far * cosPitch];
  }
  function toScene(p, angle) {
    var sin = Math.sin(angle), cos = Math.cos(angle);
    return [p[0], p[1] * sin - p[2] * cos, p[1] * cos + p[2] * sin];
  }

  // Axes of the planets, given as they look from 36 degrees up: leaning by
  // `lean`, north end a little towards us. u and v span the equator.
  PLANETS.concat(SUN).forEach(function (p) {
    var sin = 0.31, cos = Math.sqrt(1 - sin * sin);
    var axis = [Math.sin(p.lean) * cos, Math.cos(p.lean) * cos, sin];
    var u = [-sin * axis[0] / cos, -sin * axis[1] / cos, cos];
    p.axis = toScene(axis, 0.63);
    p.u = toScene(u, 0.63);
    p.v = toScene(cross(axis, u), 0.63);
  });

  function layout() {
    dpr = window.devicePixelRatio || 1;
    width = window.innerWidth;
    height = window.innerHeight;
    [canvas, sky].forEach(function (c) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    });

    var navbar = document.querySelector('.navbar');
    var top = navbar ? navbar.offsetHeight : 0;
    sunX = halfW = width / 2;
    halfH = (height - top) / 2;
    sunY = top + halfH;

    var atHome = !yaw && pitch === home;
    home = Math.asin(Math.min(1, Math.max(0.45, halfH / halfW)));
    if (atHome) pitch = home;
    var planeH = halfH / Math.sin(home); // screen half-height, measured in the orbital plane
    scale = Math.min(1.25, Math.max(0.6, 0.8 * Math.min(halfW, planeH) / 650));
    PLANETS.concat(SUN).forEach(buildSprite);
    corona = null;
    PLANETS.forEach(function (p) {
      // Point Pluto's aphelion at the lower-right corner, the roomiest
      // direction, so its whole orbit stays on screen.
      if (p.e) p.perihelion = Math.PI - Math.atan2(planeH, halfW);
    });
    layoutSky();
    setView();
  }

  // Everything that follows from yaw and pitch.
  function setView() {
    cosYaw = Math.cos(yaw);
    sinYaw = Math.sin(yaw);
    tilt = Math.sin(pitch);
    cosPitch = Math.cos(pitch);
    // Neptune's orbit spans most of the screen; the rest scale from it.
    unit = 0.8 * Math.min(halfW, halfH / tilt) / Math.sqrt(30.1);
    PLANETS.forEach(function (p) { p.a = unit * Math.sqrt(p.au); });
    PLANETS.concat(SUN).forEach(orientSprite);
  }

  // Point on an orbit at eccentric anomaly E: on the screen, and in the plane
  // as we see it (right, far).
  function project(p, E) {
    var e = p.e || 0;
    var px = p.a * (Math.cos(E) - e);
    var py = p.a * Math.sqrt(1 - e * e) * Math.sin(E);
    var w = (p.perihelion || 0) + yaw;
    var right = px * Math.cos(w) - py * Math.sin(w);
    var far = px * Math.sin(w) + py * Math.cos(w);
    return { x: sunX + right, y: sunY - far * tilt, right: right, far: far };
  }

  function position(p, t) {
    var m = p.phase + p.speed * t;
    if (!p.e) return project(p, m);
    // Kepler's equation, so Pluto speeds up near perihelion.
    var E = m;
    for (var k = 0; k < 4; k++) E -= (E - p.e * Math.sin(E) - m) / (1 - p.e * Math.cos(E));
    return project(p, E);
  }

  // Unit vector from a planet to the sun, in the sprites' directions, moved
  // towards us: planets on the near side of the sun would otherwise show us
  // little but their night side.
  function lightAt(pos) {
    var r = Math.sqrt(pos.right * pos.right + pos.far * pos.far) || 1;
    var x = -pos.right / r, y = -pos.far / r * tilt, z = pos.far / r * cosPitch * 0.5 + 0.35;
    var l = Math.sqrt(x * x + y * y + z * z);
    return [x / l, y / l, z / l];
  }

  /* ---------- The sky: drawn when the view, size or theme changes ---------- */

  // The sky is a sphere around the scene, described by directions along the
  // Milky Way: the first two axes lie in its plane, the third is its pole.
  // Map of its glow, by longitude and latitude: brightness, and how close to
  // the core.
  var GLOW_W = 640, GLOW_H = 112, GLOW_TOP = 0.55; // latitude at the edges, radians
  var glowLight = new Float32Array(GLOW_W * GLOW_H), glowCore = new Float32Array(GLOW_W * GLOW_H);
  function paintGlow(from, to) {
    for (var i = from; i < to; i++) {
      var lon = ((i + 0.5) / GLOW_W - 0.5) * TAU, x = Math.cos(lon), y = Math.sin(lon);
      var core = Math.exp(-Math.pow((lon * 1.07 + 0.62) / 0.34, 2));
      for (var j = 0; j < GLOW_H; j++) {
        var across = ((j + 0.5) / GLOW_H * 2 - 1) * GLOW_TOP * 1.07;
        across += 0.05 * Math.sin(lon * 3 + 0.6) + 0.1 * (fbm(x * 3.2, y * 3.2, across * 3, 3) - 0.5);
        var spread = across / (0.13 + 0.07 * core);
        var band = Math.exp(-spread * spread);
        if (band < 0.004) continue;
        var clouds = fbm(x * 7.5 + 9, y * 7.5, across * 14, 5);
        // Dust: dark filaments along the middle of the band.
        var dust = smooth(0.46, 0.55, fbm(x * 8.6, y * 8.6 + 4, across * 24, 5)) * Math.exp(-Math.pow(spread / 0.6, 2));
        glowLight[j * GLOW_W + i] = band * (0.4 + 1.05 * smooth(0.3, 0.68, clouds)) * (0.62 + 0.6 * core) * (1 - 0.85 * dust);
        glowCore[j * GLOW_W + i] = core * band;
      }
    }
  }

  // Tens of thousands of faint stars, crowding into the Milky Way, in groups
  // that look the same so they are quick to draw. Shuffled within a group:
  // drawing the first part of each just thins them out.
  var FAINT = [], FAINT_AREA = 2160000; // window area, in px, that shows them all
  function scatterFaint() {
    var random = seeded(1610);
    for (var g = 0; g < 30; g++) {
      var level = Math.floor(g / 5), dim = level < 4 ? (level + 0.5) / 4 * 0.93 : 0.95 + (level - 4) * 0.035;
      FAINT.push({ tint: g % 5, alpha: 0.08 + 0.3 * Math.pow(dim, 3), r: level < 4 ? 0 : 0.45 + 9 * (dim - 0.93), at: [] });
    }
    function add(at) {
      var dim = random(), level = dim < 0.93 ? Math.floor(dim / 0.93 * 4) : dim < 0.965 ? 4 : 5;
      FAINT[level * 5 + Math.floor(random() * 5)].at.push(at[0], at[1], at[2]);
    }
    for (var i = 0; i < 15000; i++) add(onSphere(random() * TAU, random() * 2 - 1));
    for (i = 0; i < 300000; i++) {
      var lon = random(), lat = random() + random() - 1; // more tries near the middle
      var light = glowLight[Math.floor((lat * 0.5 / GLOW_TOP + 1) / 2 * GLOW_H) * GLOW_W + Math.floor(lon * GLOW_W)];
      if (random() * (1 - Math.abs(lat)) < 0.6 * Math.pow(light, 1.6)) add(onSphere((lon - 0.5) * TAU, Math.sin(lat * 0.5)));
    }
    FAINT.forEach(function (group) { group.at = new Float32Array(group.at); });
  }

  // The slow preparations, in small steps so the page never freezes.
  var chores = PLANETS.concat(SUN).map(function (p) {
    return function () { p.map = paintMap(p); };
  });
  [0, 1, 2, 3].forEach(function (part) {
    chores.push(function () { paintGlow(part * GLOW_W / 4, (part + 1) * GLOW_W / 4); });
  });
  chores.push(scatterFaint);

  // Stereographic picture of the sphere: its center is where we look, and the
  // corners of the screen are some 50 degrees away.
  var skyAxes = [], hazeDirections = null, starsShown = [];
  function layoutSky() {
    var diagonal = Math.sqrt(width * width + height * height) / 2;
    focal = 1.072 * diagonal;
    // The Milky Way runs corner to corner in the opening view, so it shows on
    // both sides of the page.
    var ahead = [0, 0, -1], along = [width / 2 / diagonal, height / 2 / diagonal, 0];
    var axes = [ahead, along, cross(ahead, along)];
    skyAxes = axes.map(function (axis) { return toScene(axis, home); });
    // Directions, as seen by us, of the points of the coarse haze canvas.
    var cell = Math.max(width, height) / 256;
    haze.width = Math.round(width / cell);
    haze.height = Math.round(height / cell);
    hazeDirections = new Float32Array(haze.width * haze.height * 3);
    for (var j = 0, k = 0; j < haze.height; j++) {
      for (var i = 0; i < haze.width; i++, k += 3) {
        hazeDirections.set(directionAt((i + 0.5) / haze.width * width, (j + 0.5) / haze.height * height), k);
      }
    }
    // Pin the stars that have a place on the screen to the sphere, and drop
    // the others that would show among them.
    var share = Math.min(1, width * height / 9000 / ON_SCREEN);
    starsShown = STARS.filter(function (star, i) {
      if (i < ON_SCREEN) {
        var d = directionAt(star.x * width, star.y * height);
        star.at = axes.map(function (axis) { return dot(axis, d); });
        return i < share * ON_SCREEN;
      }
      var c = [0, 1, 2].map(function (n) { return dot(star.at, [axes[0][n], axes[1][n], axes[2][n]]); });
      var spot = place(c[0], c[1], c[2]);
      return i % ON_SCREEN < share * ON_SCREEN && !(spot && spot[0] > 0 && spot[0] < width && spot[1] > 0 && spot[1] < height);
    });
  }
  function directionAt(x, y) {
    var dx = (x - sunX) / focal / 2, dy = (sunY - y) / focal / 2, r = dx * dx + dy * dy;
    return [2 * dx / (1 + r), 2 * dy / (1 + r), (r - 1) / (1 + r)];
  }
  function place(x, y, z) {
    if (z > -0.3) return null; // to the side or behind us
    var k = 2 * focal / (1 - z);
    return [sunX + x * k, sunY - y * k];
  }

  function drawHaze(axes) {
    var w = haze.width, image = hazeCtx.createImageData(w, haze.height), out = image.data, d = hazeDirections;
    var cool = channels(STAR_COOL), warm = channels(STAR_WARM);
    var a = axes[0], b = axes[1], c = axes[2], top = Math.sin(GLOW_TOP);
    for (var k = 0, o = 0; k < d.length; k += 3, o += 4) {
      var x = d[k], y = d[k + 1], z = d[k + 2];
      var north = x * c[0] + y * c[1] + z * c[2];
      if (north > top || north < -top) continue;
      var lon = Math.atan2(x * b[0] + y * b[1] + z * b[2], x * a[0] + y * a[1] + z * a[2]);
      // Blend the four nearest points of the map; it wraps around sideways.
      var u = (lon / TAU + 0.5) * GLOW_W - 0.5 + GLOW_W, v = (Math.asin(north) / GLOW_TOP + 1) / 2 * GLOW_H - 0.5;
      v = Math.max(0, Math.min(GLOW_H - 1.001, v));
      var i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      var p = j * GLOW_W + i % GLOW_W, q = j * GLOW_W + (i + 1) % GLOW_W;
      var pp = (1 - fu) * (1 - fv), qp = fu * (1 - fv), pq = (1 - fu) * fv, qq = fu * fv;
      var light = glowLight[p] * pp + glowLight[q] * qp + glowLight[p + GLOW_W] * pq + glowLight[q + GLOW_W] * qq;
      var core = 0.6 * (glowCore[p] * pp + glowCore[q] * qp + glowCore[p + GLOW_W] * pq + glowCore[q + GLOW_W] * qq);
      out[o] = cool[0] + (warm[0] - cool[0]) * core;
      out[o + 1] = cool[1] + (warm[1] - cool[1]) * core;
      out[o + 2] = cool[2] + (warm[2] - cool[2]) * core;
      out[o + 3] = 255 * HAZE * light;
    }
    hazeCtx.putImageData(image, 0, 0);
  }

  function drawFaintStars(axes, detail) {
    var share = detail * Math.min(1, width * height / FAINT_AREA);
    var a = axes[0], b = axes[1], c = axes[2];
    FAINT.forEach(function (group) {
      var at = group.at, end = Math.floor(at.length / 3 * share) * 3, r = group.r;
      skyCtx.globalAlpha = Math.min(1, STAR_STRENGTH * group.alpha);
      skyCtx.fillStyle = 'rgb(' + TINTS[group.tint] + ')';
      if (r) skyCtx.beginPath();
      for (var i = 0; i < end; i += 3) {
        var p = at[i], q = at[i + 1], s = at[i + 2];
        var z = p * a[2] + q * b[2] + s * c[2];
        if (z > -0.3) continue;
        var k = 2 * focal / (1 - z);
        var x = sunX + (p * a[0] + q * b[0] + s * c[0]) * k, y = sunY - (p * a[1] + q * b[1] + s * c[1]) * k;
        if (x < 0 || y < 0 || x > width || y > height) continue;
        if (r) {
          skyCtx.moveTo(x + r, y);
          skyCtx.arc(x, y, r, 0, TAU);
        } else {
          skyCtx.fillRect(x, y, 0.7, 0.7); // too small for its shape to show
        }
      }
      if (r) skyCtx.fill();
    });
    skyCtx.globalAlpha = 1;
  }

  function drawOrbit(p) {
    skyCtx.beginPath();
    if (p.e) {
      skyCtx.setLineDash([2, 5]);
      for (var k = 0; k <= 240; k++) {
        var pt = project(p, TAU * k / 240);
        if (k === 0) skyCtx.moveTo(pt.x, pt.y);
        else skyCtx.lineTo(pt.x, pt.y);
      }
    } else {
      skyCtx.ellipse(sunX, sunY, p.a, p.a * tilt, 0, 0, TAU);
    }
    skyCtx.stroke();
    skyCtx.setLineDash([]);
  }

  // detail: share of the faint stars to draw.
  function drawSky(detail) {
    var axes = skyAxes.map(toCamera);
    drawHaze(axes);
    skyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    skyCtx.clearRect(0, 0, width, height);
    drawFaintStars(axes, detail);
    skyCtx.lineWidth = 1;
    skyCtx.strokeStyle = ORBIT;
    PLANETS.forEach(drawOrbit);
    starsShown.forEach(function (star) {
      var p = star.at;
      star.spot = place(p[0] * axes[0][0] + p[1] * axes[1][0] + p[2] * axes[2][0],
        p[0] * axes[0][1] + p[1] * axes[1][1] + p[2] * axes[2][1],
        p[0] * axes[0][2] + p[1] * axes[1][2] + p[2] * axes[2][2]);
    });
  }

  /* ---------- What moves: drawn every frame ---------- */

  function drawStars(t) {
    starsShown.forEach(function (star) {
      if (!star.spot) return;
      var x = star.spot[0], y = star.spot[1];
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) return;
      var flicker = reduceMotion ? 0 : Math.sin(t * star.twinkle + star.phase);
      ctx.globalAlpha = Math.min(1, Math.max(0.04, STAR_STRENGTH * (star.alpha + 0.1 * flicker)));
      ctx.fillStyle = 'rgb(' + TINTS[star.tint] + ')';
      ctx.beginPath();
      ctx.arc(x, y, star.r, 0, TAU);
      ctx.fill();
      if (star.bright > 0.4) {
        var reach = 3 + 13 * star.bright * (1 + 0.08 * flicker);
        ctx.drawImage(GLOWS[star.tint], x - reach, y - reach, reach * 2, reach * 2);
      }
    });
    ctx.globalAlpha = 1;
  }

  function drawAsteroids(t) {
    ctx.fillStyle = 'rgb(' + ROCK + ')';
    ASTEROIDS.slice(0, Math.round(unit * 4)).forEach(function (rock) { // fewer where the belt is small
      var a = unit * Math.sqrt(rock.au), angle = rock.phase + rock.speed * t + yaw;
      ctx.globalAlpha = rock.alpha;
      ctx.beginPath();
      ctx.arc(sunX + a * Math.cos(angle), sunY - a * (Math.sin(angle) * tilt + rock.lift * cosPitch), rock.r, 0, TAU);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function drawMoons(p, pos, t, front) {
    (p.moons || []).forEach(function (moon) {
      // Same plane as the planet's equator.
      var angle = TAU * t / (EARTH_DAY * Math.pow(moon.period, 0.6));
      var orbit = moon.orbit * p.size * scale, cos = Math.cos(angle) * orbit, sin = Math.sin(angle) * orbit;
      var u = p.sprite.u, v = p.sprite.v;
      if (front !== cos * u[2] + sin * v[2] > 0) return;
      var x = cos * u[0] + sin * v[0], y = -cos * u[1] - sin * v[1];
      // Fade out while crossing the planet's name.
      ctx.globalAlpha = x > p.size * scale ? smooth(5, 10, Math.abs(y)) : 1;
      ctx.fillStyle = moon.color;
      ctx.beginPath();
      ctx.arc(pos.x + x, pos.y + y, moon.size * scale, 0, TAU);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function drawPlanet(p, pos, t) {
    drawMoons(p, pos, t, false);
    renderSprite(p, t, lightAt(pos));
    drawSprite(p, pos.x, pos.y);
    drawMoons(p, pos, t, true);
  }

  // The names go on top of everything. One that would lie over the sun, or over
  // a bigger planet or its name, fades out until it is clear again.
  var BY_SIZE = PLANETS.slice().sort(function (a, b) { return b.size - a.size; });
  var NAME_FADE = 0.4; // seconds
  var namesDrawn = 0;
  function drawNames(placed, t) {
    var step = reduceMotion ? 1 : Math.abs(t - namesDrawn) / NAME_FADE;
    var taken = [{ left: sunX, right: sunX, y: sunY, r: SUN.size * scale }];
    namesDrawn = t;
    ctx.font = 'italic 11px Georgia, serif';
    ctx.fillStyle = LABEL;
    BY_SIZE.forEach(function (p) {
      var pos = placed.filter(function (o) { return o.p === p; })[0].pos, size = p.size * scale;
      var x = pos.x + (p.ring ? size * 2.1 : size) + 6;
      var name = { left: x + 5, right: x + ctx.measureText(p.name).width - 5, y: pos.y, r: 5 };
      var covers = taken.some(function (b) {
        var dx = Math.max(0, name.left - b.right, b.left - name.right), dy = name.y - b.y, r = name.r + b.r;
        return dx * dx + dy * dy < r * r;
      });
      taken.push({ left: pos.x, right: pos.x, y: pos.y, r: size });
      if (!covers) taken.push(name);
      p.nameSeen = Math.max(0, Math.min(1, (p.nameSeen || 0) + (covers ? -step : step)));
      ctx.globalAlpha = p.nameSeen;
      ctx.fillText(p.name, x, pos.y + 4);
    });
    ctx.globalAlpha = 1;
  }

  // Corona: a glow that falls off fast, broken into faint streamers.
  function buildCorona() {
    var half = Math.ceil(125 * scale), w = half * 2, sun = SUN.size * scale;
    corona = makeCanvas(w, w);
    var g = corona.getContext('2d'), image = g.createImageData(w, w), color = channels(CORONA);
    for (var j = 0, k = 0; j < w; j++) {
      for (var i = 0; i < w; i++, k += 4) {
        var x = i + 0.5 - half, y = j + 0.5 - half, d = Math.sqrt(x * x + y * y);
        var away = Math.max(0, d / sun - 1);
        var streamer = fbm(x / d * 2.2 + 5, y / d * 2.2 + 5, away * 0.25, 3);
        var glow = 0.9 * Math.exp(-away * 1.9) + 0.75 * Math.exp(-away * 0.62) * (0.75 + 0.5 * smooth(0.2, 0.8, streamer));
        image.data[k] = color[0] + 20 * Math.exp(-away * 2);
        image.data[k + 1] = color[1] + 30 * Math.exp(-away * 2);
        image.data[k + 2] = color[2] + 40 * Math.exp(-away * 2);
        image.data[k + 3] = 255 * Math.min(1, GLOW * glow * (1 - smooth(0.35, 1, d / half))) + Math.random() - 0.5; // dithered
      }
    }
    g.putImageData(image, 0, 0);
  }

  function drawCorona(t) {
    if (!corona) buildCorona();
    // Two copies turning against each other, so the streamers shift slowly.
    [0.02, -0.013].forEach(function (speed) {
      ctx.save();
      ctx.translate(sunX, sunY);
      ctx.rotate(speed * t % TAU);
      if (speed < 0) ctx.scale(-1, 1);
      ctx.globalAlpha = 0.6;
      ctx.drawImage(corona, -corona.width / 2, -corona.height / 2);
      ctx.restore();
    });
  }

  function draw(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    drawStars(t);
    drawAsteroids(t);

    // From far to near, so that nearer ones, and the sun, cover those behind.
    // The glow of the sun stays behind them all: it is too wide to pass from
    // one side to the other without a jump.
    drawCorona(t);
    var placed = PLANETS.map(function (p) {
      var pos = position(p, t);
      return { p: p, pos: pos, depth: pos.far * cosPitch };
    });
    placed.sort(function (a, b) { return b.depth - a.depth; });
    placed.forEach(function (o) { if (o.depth > 0) drawPlanet(o.p, o.pos, t); });
    renderSprite(SUN, t, null);
    drawSprite(SUN, sunX, sunY);
    placed.forEach(function (o) { if (o.depth <= 0) drawPlanet(o.p, o.pos, t); });
    drawNames(placed, t);
  }

  // Wall-clock time keeps the planets where they were across page loads.
  var opened = Date.now() / 1000;
  function now() {
    return reduceMotion ? opened : Date.now() / 1000;
  }

  /* ---------- Turning the view ---------- */

  var drag = null; // the pointer turning the view, while it is down
  var turnSpeed = 0, tiltSpeed = 0; // radians per second, after it lets go
  var FASTEST = 5; // for those; it glides on by a quarter of that, in radians
  var returning = false; // on the way back to the opening view
  var drawnYaw = 0, drawnPitch = 0, turning = false, detail = 1, late = 0;

  // Move the view on by dt seconds; true if it has changed since last drawn.
  function turnView(dt) {
    if (returning) {
      var step = 1 - Math.exp(-dt * 7);
      yaw -= yaw * step;
      pitch += (home - pitch) * step;
      if (Math.abs(yaw) + Math.abs(pitch - home) < 0.001) {
        yaw = 0;
        pitch = home;
        returning = false;
      }
    } else if (!drag && (turnSpeed || tiltSpeed)) {
      yaw += turnSpeed * dt;
      pitch = Math.max(LOWEST, Math.min(HIGHEST, pitch + tiltSpeed * dt));
      turnSpeed *= Math.exp(-dt * 4);
      tiltSpeed *= Math.exp(-dt * 4);
      if (Math.abs(turnSpeed) + Math.abs(tiltSpeed) < 0.02) turnSpeed = tiltSpeed = 0;
    }
    return yaw !== drawnYaw || pitch !== drawnPitch;
  }

  function redraw(share) {
    if (yaw !== drawnYaw || pitch !== drawnPitch) setView();
    drawnYaw = yaw;
    drawnPitch = pitch;
    drawSky(share);
    draw(now());
  }

  function frame(stamp) {
    if (!running) {
      looping = false;
      return;
    }
    var gap = stamp - lastFrame;
    if (turnView(Math.min(gap, 100) / 1000)) {
      // On a computer too slow to keep up, thin out the faint stars until the
      // view comes to rest.
      late = turning && gap > 45 ? late + 1 : 0;
      if (late > 3 && detail > 0.2) {
        detail /= 2;
        late = 0;
      }
      turning = true;
      lastFrame = stamp;
      redraw(detail);
    } else if (turning) {
      turning = false;
      lastFrame = stamp;
      if (detail < 1) redraw(1);
    } else if (gap >= 33) { // ~30 fps is plenty for this pace
      lastFrame = stamp;
      draw(now());
    }
    window.requestAnimationFrame(frame);
  }

  // Under prefers-reduced-motion nothing moves by itself, but the view still
  // follows the hand.
  var queued = false;
  function follow() {
    if (looping || queued) return;
    queued = true;
    window.requestAnimationFrame(function () {
      queued = false;
      redraw(1);
    });
  }

  document.addEventListener('pointerdown', function (event) {
    if (!root.classList.contains('cosmos-only') || !canvas.classList.contains('is-ready')) return;
    // Control-click opens the context menu on a Mac.
    if (!event.isPrimary || event.button || event.ctrlKey || event.target.closest('button')) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
    turnSpeed = tiltSpeed = 0;
    returning = false;
    root.classList.add('cosmos-dragging');
    try { root.setPointerCapture(event.pointerId); } catch (e) {}
  });
  document.addEventListener('pointermove', function (event) {
    if (!drag || event.pointerId !== drag.id) return;
    // Let go where we could not see it, e.g. over a menu.
    if (!event.buttons) return endDrag();
    var dx = (event.clientX - drag.x) * 0.005, dy = (event.clientY - drag.y) * 0.004;
    var dt = Math.max(1, event.timeStamp - drag.time) / 1000;
    yaw += dx;
    pitch = Math.max(LOWEST, Math.min(HIGHEST, pitch + dy));
    // Averaged over the last few moves, for the glide after letting go.
    var weight = Math.min(1, dt / 0.05);
    turnSpeed += (dx / dt - turnSpeed) * weight;
    tiltSpeed += (dy / dt - tiltSpeed) * weight;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.time = event.timeStamp;
    follow();
  });
  function endDrag(event) {
    if (!drag || event && event.pointerId !== drag.id) return;
    // No glide if the pointer had stopped before letting go.
    if (reduceMotion || !event || event.type !== 'pointerup' || event.timeStamp - drag.time > 80) turnSpeed = tiltSpeed = 0;
    turnSpeed = Math.max(-FASTEST, Math.min(FASTEST, turnSpeed));
    tiltSpeed = Math.max(-FASTEST, Math.min(FASTEST, tiltSpeed));
    drag = null;
    root.classList.remove('cosmos-dragging');
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  document.addEventListener('lostpointercapture', endDrag);

  function returnHome() {
    endDrag();
    turnSpeed = tiltSpeed = 0;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw)); // the short way round
    returning = yaw !== 0 || pitch !== home;
    if (!returning || running) return;
    yaw = 0;
    pitch = home;
    returning = false;
    if (canvas.classList.contains('is-ready')) redraw(1);
  }

  /* ---------- Start, button, events ---------- */

  var preparing = false;
  function prepare() {
    if (chores.length) {
      chores.shift()();
      setTimeout(prepare, 0);
    } else {
      start();
    }
  }

  function start() {
    // Hidden on small screens (style.css) unless the page is hidden too.
    var visible = getComputedStyle(canvas).display !== 'none';
    running = visible && !reduceMotion && !chores.length;
    if (!visible) return;
    if (chores.length) {
      if (!preparing) setTimeout(prepare, 0);
      preparing = true;
      return;
    }
    // The sky only needs redrawing when the window has changed.
    if (width !== window.innerWidth || height !== window.innerHeight || dpr !== (window.devicePixelRatio || 1)) {
      readColors();
      layout();
      drawnYaw = yaw;
      drawnPitch = pitch;
      drawSky(1);
    }
    draw(now());
    [haze, sky, canvas].forEach(function (c) { c.classList.add('is-ready'); });
    if (running && !looping) {
      looping = true;
      window.requestAnimationFrame(frame);
    }
  }

  // Button that hides the page so the whole background is visible.
  var toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'cosmos-toggle';
  toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="5"></circle>' +
    '<ellipse cx="12" cy="12" rx="10.5" ry="3.5" transform="rotate(-25 12 12)"></ellipse></svg>';
  document.body.appendChild(toggle);

  function setBackgroundOnly(on) {
    // Width of the scrollbar about to go, so nothing shifts (style.css).
    if (on) root.style.setProperty('--scrollbar', Math.max(0, window.innerWidth - root.clientWidth) + 'px');
    root.classList.toggle('cosmos-only', on);
    var label = on ? 'Back to the page' : 'Show the background only';
    toggle.setAttribute('aria-pressed', String(on));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    start();
    if (!on) returnHome();
  }

  toggle.addEventListener('click', function () {
    setBackgroundOnly(!root.classList.contains('cosmos-only'));
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && root.classList.contains('cosmos-only')) setBackgroundOnly(false);
  });

  // The new colors go on new canvases. The old theme stays in view for a moment
  // (switchTheme in main.js), and in Safari it would show them too soon.
  function renew(old) {
    var fresh = old.cloneNode(false);
    fresh.addEventListener('contextrestored', restore);
    old.parentNode.replaceChild(fresh, old);
    setTimeout(function () { old.width = 0; }, 1000); // free its memory
    return fresh;
  }
  document.addEventListener('themechange', function () {
    readColors();
    if (!canvas.classList.contains('is-ready')) return;
    hazeCtx = (haze = renew(haze)).getContext('2d');
    skyCtx = (sky = renew(sky)).getContext('2d');
    ctx = (canvas = renew(canvas)).getContext('2d');
    drawSky(1);
    draw(now());
  });

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(start, 150);
  });

  // Moving to a screen with another pixel density changes no size, so there may
  // be no resize event. (addEventListener: Safari from 14.)
  function watchDensity() {
    var density = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
    if (!density.addEventListener) return;
    density.addEventListener('change', function () {
      start();
      watchDensity();
    }, { once: true });
  }
  watchDensity();

  // The browser may drop what a canvas holds, e.g. when the graphics driver
  // restarts, and hand it back blank: set everything up again.
  function restore() {
    width = 0;
    start();
  }
  [haze, sky, canvas].forEach(function (c) { c.addEventListener('contextrestored', restore); });

  setBackgroundOnly(false);
})();
