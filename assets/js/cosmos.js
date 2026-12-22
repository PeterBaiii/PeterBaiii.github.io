// Background orrery: a slow solar system (Pluto included) drawn behind the
// page, plus a button that hides the page to show the whole background.
// Shown in the margins on desktop; a single still frame under
// prefers-reduced-motion.
//
// Two stacked canvases: "sky" holds everything that stands still (Milky Way,
// faint stars, orbits) and is drawn once; the one in the page holds what moves.
(function () {
  var canvas = document.querySelector('.cosmos');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var sky = canvas.cloneNode(false);
  var skyCtx = sky.getContext('2d');
  canvas.parentNode.insertBefore(sky, canvas);
  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var TAU = Math.PI * 2;
  // Theme colors, read from the --cosmos-* properties in style.css.
  var STAR = '36, 76, 100', ORBIT = 'rgba(36, 76, 100, 0.18)', LABEL = 'rgba(100, 112, 125, 0.75)';
  var STAR_COOL = '38, 84, 148', STAR_WARM = '150, 92, 48';
  var STAR_STRENGTH = 1, GLOW = 0.35, HAZE = 0.09, NIGHT = 0.7;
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

  // Saturn's rings: opacity at a distance from the center, in planet radii.
  var RING_OUTER = 2.27, RING_TILT = 0.31; // sine of the angle we see them at
  function ringOpacity(r) {
    return 0.28 * smooth(1.22, 1.3, r) * (1 - smooth(1.5, 1.54, r)) + // C ring
      (0.82 + 0.14 * Math.sin(r * 47)) * smooth(1.5, 1.56, r) * (1 - smooth(1.93, 1.96, r)) + // B ring
      0.66 * smooth(2.02, 2.05, r) * (1 - smooth(2.23, RING_OUTER, r)); // A ring, past the Cassini division
  }

  // Everything about a body's sprite that depends only on its size in device
  // pixels, worked out once: for each pixel, where it falls on the sphere.
  // Directions are x right, y up, z towards the viewer.
  function buildSprite(p, dpr) {
    var radius = p.size * scale * dpr;
    if (p.sprite && p.sprite.radius === radius) return;
    if (!p.map) p.map = paintMap(p);
    var half = Math.ceil(radius * (p.ring ? RING_OUTER : p.air ? 1.2 : 1)) + 1, w = half * 2;
    var s = p.sprite = {
      radius: radius, w: w, canvas: makeCanvas(w, w), cover: new Float32Array(w * w),
      x: new Float32Array(w * w), y: new Float32Array(w * w), z: new Float32Array(w * w),
      row: new Uint16Array(w * w), lon: new Float32Array(w * w)
    };
    s.ctx = s.canvas.getContext('2d');
    s.image = s.ctx.createImageData(w, w);
    // The axis, and the two directions that span the equator.
    var cos = Math.sqrt(1 - RING_TILT * RING_TILT);
    var ax = Math.sin(p.lean) * cos, ay = Math.cos(p.lean) * cos, az = RING_TILT;
    var fx = -az * ax / cos, fy = -az * ay / cos, fz = cos;
    var ex = ay * fz - az * fy, ey = az * fx - ax * fz, ez = ax * fy - ay * fx;
    s.axis = [ax, ay, az];
    if (p.ring) s.ring = new Float32Array(w * w);
    for (var j = 0, k = 0; j < w; j++) {
      for (var i = 0; i < w; i++, k++) {
        var x = (i + 0.5 - half) / radius, y = (half - j - 0.5) / radius;
        var d = Math.sqrt(x * x + y * y);
        if (s.ring) {
          // Averaged down the pixel: the rings are thin when seen this flat.
          for (var n = -2; n <= 2; n++) {
            var yn = y + n / 5 / radius, zn = -(x * ax + yn * ay) / az;
            s.ring[k] += ringOpacity(Math.sqrt(x * x + yn * yn + zn * zn)) / 5;
          }
        }
        s.x[k] = x;
        s.y[k] = y;
        s.cover[k] = clamp((1 - d) * radius + 0.5);
        if (!s.cover[k]) continue;
        if (d > 1) { x /= d; y /= d; }
        var z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        s.z[k] = z;
        s.row[k] = Math.min(MAP_H - 1, Math.floor((0.5 - Math.asin(Math.max(-1, Math.min(1, x * ax + y * ay + z * az))) / Math.PI) * MAP_H));
        s.lon[k] = (Math.atan2(x * ex + y * ey + z * ez, x * fx + y * fy + z * fz) / TAU + 1) * MAP_W;
      }
    }
  }

  // Draw a body's sprite, turned to time t. light: unit vector to the sun, or
  // null for the sun itself.
  function renderSprite(p, t, light) {
    var s = p.sprite, out = s.image.data, map = p.map;
    var turn = MAP_W - (p.spin * t / TAU % 1 + 1) % 1 * MAP_W;
    var ax = s.axis[0], ay = s.axis[1], az = s.axis[2];
    var air = p.air && channels(p.air), ringColor = p.ring && mix(hex(p.color), [250, 236, 206], 0.35);
    var lx = 0, ly = 0, lz = 0, sunHeight = 0;
    if (light) {
      lx = light[0]; ly = light[1]; lz = light[2];
      sunHeight = lx * ax + ly * ay + lz * az;
    }
    for (var k = 0, o = 0; k < s.cover.length; k++, o += 4) {
      var x = s.x[k], y = s.y[k], z = s.z[k], alpha = s.cover[k], r = 0, g = 0, b = 0;
      if (alpha) {
        var m = (s.row[k] * MAP_W + (Math.floor(s.lon[k] + turn) & (MAP_W - 1))) * 3;
        var shade;
        if (light) {
          var day = x * lx + y * ly + z * lz;
          day = Math.pow(clamp(day * 0.9 + 0.1), 0.7);
          if (s.ring && Math.abs(sunHeight) > 0.02) {
            // Shadow of the rings: where the way to the sun crosses them.
            var up = -(x * ax + y * ay + z * az) / sunHeight;
            if (up > 0) {
              var qx = x + up * lx, qy = y + up * ly, qz = z + up * lz;
              day *= 1 - 0.65 * ringOpacity(Math.sqrt(qx * qx + qy * qy + qz * qz));
            }
          }
          shade = (NIGHT + (1 - NIGHT) * day) * (0.86 + 0.18 * z);
        } else {
          shade = 0.72 + 0.3 * Math.sqrt(z); // limb darkening
        }
        r = map[m] * shade;
        g = map[m + 1] * shade;
        b = map[m + 2] * shade * (light ? 1 : 0.8 + 0.2 * z);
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
        var rz = -(x * ax + y * ay) / az;
        var along = x * lx + y * ly + rz * lz;
        var off = Math.sqrt(Math.max(0, x * x + y * y + rz * rz - along * along));
        // In the planet's shadow behind it, else fully lit.
        var lit = along < 0 ? smooth(0.96, 1.04, off) : 1;
        lit = NIGHT * 0.8 + (1 - NIGHT * 0.8) * lit;
        var ring = s.ring[k];
        var over = rz > 0 ? ring : ring * (1 - alpha); // in front of, or behind, the globe
        var under = rz > 0 ? alpha * (1 - ring) : alpha;
        var both = over + under;
        r = (r * under + ringColor[0] * lit * over) / both;
        g = (g * under + ringColor[1] * lit * over) / both;
        b = (b * under + ringColor[2] * lit * over) / both;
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
  // tint runs from 0 (blue) to 4 (orange), white being the most common.
  var STARS = [];
  (function () {
    var random = seeded(20261108), more = seeded(1054);
    for (var i = 0; i < 160; i++) {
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
        lift: (random() + random() - 1) * 0.05, // off the plane, as a share of the orbit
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
    STAR_STRENGTH = number('--cosmos-star-strength', 1);
    GLOW = number('--cosmos-glow', 0.35);
    HAZE = number('--cosmos-haze', 0.09);
    NIGHT = number('--cosmos-night', 0.7);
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

  /* ---------- Layout ---------- */

  // tilt: vertical squash of the orbital plane, as if viewed at an angle, so
  // the orbits match the screen's shape (1 = seen from straight above).
  var width = 0, height = 0, sunX = 0, sunY = 0, tilt = 1, scale = 1, starCount = 0;
  var unit = 1, dpr = 1, corona = null, galaxy = null;
  var running = false, looping = false, lastFrame = 0;

  function layout() {
    dpr = window.devicePixelRatio || 1;
    width = window.innerWidth;
    height = window.innerHeight;
    [canvas, sky].forEach(function (c) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
      c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    });

    var navbar = document.querySelector('.navbar');
    var top = navbar ? navbar.offsetHeight : 0;
    sunX = width / 2;
    sunY = top + (height - top) / 2;

    // Neptune's orbit spans most of the screen; the rest scale from it.
    var halfW = width / 2, halfH = (height - top) / 2;
    tilt = Math.min(1, Math.max(0.45, halfH / halfW));
    var planeH = halfH / tilt; // screen half-height, measured in the orbital plane
    var neptune = 0.8 * Math.min(halfW, planeH);
    unit = neptune / Math.sqrt(30.1);
    PLANETS.forEach(function (p) {
      p.a = unit * Math.sqrt(p.au);
      // Point Pluto's aphelion at the lower-right corner, the roomiest
      // direction, so its whole orbit stays on screen.
      if (p.e) p.perihelion = Math.PI - Math.atan2(planeH, halfW);
    });
    scale = Math.min(1.25, Math.max(0.6, neptune / 650));
    PLANETS.concat(SUN).forEach(function (p) { buildSprite(p, dpr); });
    corona = null;

    starCount = Math.min(STARS.length, Math.round(width * height / 9000));
  }

  // Point on an orbit at eccentric anomaly E, projected onto the screen.
  function project(p, E) {
    var e = p.e || 0;
    var px = p.a * (Math.cos(E) - e);
    var py = p.a * Math.sqrt(1 - e * e) * Math.sin(E);
    var w = p.perihelion || 0;
    var x = px * Math.cos(w) - py * Math.sin(w);
    var y = px * Math.sin(w) + py * Math.cos(w);
    return { x: sunX + x, y: sunY - y * tilt };
  }

  function position(p, t) {
    var m = p.phase + p.speed * t;
    if (!p.e) return project(p, m);
    // Kepler's equation, so Pluto speeds up near perihelion.
    var E = m;
    for (var k = 0; k < 4; k++) E -= (E - p.e * Math.sin(E) - m) / (1 - p.e * Math.cos(E));
    return project(p, E);
  }

  // Unit vector from a planet to the sun, in the sprites' directions. The
  // plane is seen from above at an angle, so planets on the near side of the
  // sun show us more of their night side (toned down, so they stay visible).
  function lightAt(pos) {
    var x = sunX - pos.x, y = (pos.y - sunY) / tilt;
    var r = Math.sqrt(x * x + y * y) || 1;
    x /= r;
    y /= r;
    var z = -y * Math.sqrt(1 - tilt * tilt) * 0.55 + 0.1, l = Math.sqrt(x * x + y * y * tilt * tilt + z * z);
    return [x / l, y * tilt / l, z / l];
  }

  /* ---------- The sky: drawn once per size and theme ---------- */

  // Milky Way on a coarse grid: brightness, and how close to its core.
  function buildGalaxy() {
    if (galaxy && galaxy.width === width && galaxy.height === height) return;
    var cell = Math.max(width, height) / 256;
    var w = Math.ceil(width / cell) + 1, h = Math.ceil(height / cell) + 1;
    galaxy = { width: width, height: height, cell: cell, w: w, h: h, light: new Float32Array(w * h), core: new Float32Array(w * h) };
    // The band runs corner to corner, so it shows on both sides of the page.
    var length = Math.sqrt(width * width + height * height) / 2;
    var cos = width / 2 / length, sin = height / 2 / length;
    for (var j = 0, k = 0; j < h; j++) {
      for (var i = 0; i < w; i++, k++) {
        var x = (i * cell - width / 2) / length, y = (height / 2 - j * cell) / length;
        var along = x * cos + y * sin, across = y * cos - x * sin;
        across += 0.05 * Math.sin(along * 2.6 + 0.6) + 0.1 * (fbm(along * 3, across * 3, 3, 3) - 0.5);
        var core = Math.exp(-Math.pow((along + 0.62) / 0.34, 2));
        var spread = across / (0.13 + 0.07 * core);
        var band = Math.exp(-spread * spread);
        if (band < 0.004) continue;
        var clouds = fbm(along * 7 + 9, across * 14, 1, 5);
        // Dust: dark filaments along the middle of the band.
        var dust = smooth(0.44, 0.6, fbm(along * 8, across * 24 + 4, 5, 5)) * Math.exp(-Math.pow(spread / 0.6, 2));
        galaxy.light[k] = band * (0.45 + 0.95 * smooth(0.2, 0.85, clouds)) * (0.62 + 0.6 * core) * (1 - 0.8 * dust);
        galaxy.core[k] = core * band;
      }
    }
  }

  function drawGalaxy() {
    buildGalaxy();
    var w = galaxy.w, h = galaxy.h, c = makeCanvas(w, h), g = c.getContext('2d');
    var image = g.createImageData(w, h), cool = channels(STAR_COOL), warm = channels(STAR_WARM);
    for (var k = 0; k < w * h; k++) {
      image.data.set(mix(cool, warm, 0.6 * galaxy.core[k]), k * 4);
      image.data[k * 4 + 3] = 255 * Math.min(1, HAZE * galaxy.light[k]);
    }
    g.putImageData(image, 0, 0);
    skyCtx.imageSmoothingQuality = 'high';
    skyCtx.drawImage(c, 0, 0, w * galaxy.cell, h * galaxy.cell);
  }

  // Thousands of faint stars, crowding into the Milky Way.
  function drawFaintStars() {
    var random = seeded(1610), count = Math.min(90000, Math.round(width * height / 24));
    for (var i = 0; i < count; i++) {
      var x = random() * width, y = random() * height, chance = random(), dim = random(), tint = random();
      var k = Math.round(y / galaxy.cell) * galaxy.w + Math.round(x / galaxy.cell);
      if (chance > 0.018 + 0.6 * Math.pow(galaxy.light[k], 1.6)) continue;
      skyCtx.globalAlpha = Math.min(1, STAR_STRENGTH * (0.08 + 0.3 * Math.pow(dim, 3)));
      skyCtx.fillStyle = 'rgb(' + TINTS[Math.floor(tint * 5)] + ')';
      if (dim < 0.93) {
        skyCtx.fillRect(x, y, 0.7, 0.7); // too small for its shape to show
        continue;
      }
      skyCtx.beginPath();
      skyCtx.arc(x, y, 0.45 + 9 * (dim - 0.93), 0, TAU);
      skyCtx.fill();
    }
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

  function drawSky() {
    skyCtx.clearRect(0, 0, width, height);
    drawGalaxy();
    drawFaintStars();
    skyCtx.lineWidth = 1;
    skyCtx.strokeStyle = ORBIT;
    PLANETS.forEach(drawOrbit);
  }

  /* ---------- What moves: drawn every frame ---------- */

  function drawStars(t) {
    for (var i = 0; i < starCount; i++) {
      var star = STARS[i], x = star.x * width, y = star.y * height;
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
    }
    ctx.globalAlpha = 1;
  }

  function drawAsteroids(t) {
    ctx.fillStyle = 'rgb(' + TINTS[3] + ')';
    ASTEROIDS.slice(0, Math.round(unit * 4)).forEach(function (rock) { // fewer where the belt is small
      var a = unit * Math.sqrt(rock.au), angle = rock.phase + rock.speed * t;
      ctx.globalAlpha = rock.alpha;
      ctx.beginPath();
      ctx.arc(sunX + a * Math.cos(angle), sunY - a * (Math.sin(angle) * tilt + rock.lift), rock.r, 0, TAU);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function drawMoons(p, pos, t, front) {
    (p.moons || []).forEach(function (moon) {
      var angle = TAU * t / (EARTH_DAY * Math.pow(moon.period, 0.6));
      var orbit = moon.orbit * p.size * scale, away = Math.sin(angle) * orbit * RING_TILT;
      if (front !== away < 0) return;
      // Same plane as the planet's equator.
      var along = Math.cos(angle) * orbit, cos = Math.cos(p.lean), sin = Math.sin(p.lean);
      var x = along * cos + away * sin, y = along * sin - away * cos;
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
    var size = p.size * scale;
    drawMoons(p, pos, t, false);
    renderSprite(p, t, lightAt(pos));
    drawSprite(p, pos.x, pos.y);
    drawMoons(p, pos, t, true);
    ctx.fillStyle = LABEL;
    ctx.fillText(p.name, pos.x + (p.ring ? size * 2.1 : size) + 6, pos.y + 4);
  }

  // Corona: a glow that falls off fast, broken into faint streamers.
  function buildCorona() {
    var half = Math.ceil(125 * scale), w = half * 2, sun = SUN.size * scale;
    corona = makeCanvas(w, w);
    var g = corona.getContext('2d'), image = g.createImageData(w, w);
    for (var j = 0, k = 0; j < w; j++) {
      for (var i = 0; i < w; i++, k += 4) {
        var x = i + 0.5 - half, y = j + 0.5 - half, d = Math.sqrt(x * x + y * y);
        var away = Math.max(0, d / sun - 1);
        var streamer = fbm(x / d * 2.2 + 5, y / d * 2.2 + 5, away * 0.25, 3);
        var glow = 0.9 * Math.exp(-away * 1.9) + 0.75 * Math.exp(-away * 0.62) * (0.75 + 0.5 * smooth(0.2, 0.8, streamer));
        image.data[k] = 228 + 20 * Math.exp(-away * 2);
        image.data[k + 1] = 179 + 30 * Math.exp(-away * 2);
        image.data[k + 2] = 99 + 40 * Math.exp(-away * 2);
        image.data[k + 3] = 255 * Math.min(1, GLOW * glow * (1 - smooth(0.45, 1, d / half)));
      }
    }
    g.putImageData(image, 0, 0);
  }

  function drawSun(t) {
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
    renderSprite(SUN, t, null);
    drawSprite(SUN, sunX, sunY);
  }

  function draw(t) {
    ctx.clearRect(0, 0, width, height);
    drawStars(t);
    drawAsteroids(t);

    // Planets on the far side of the tilted plane pass behind the sun.
    ctx.font = 'italic 11px Georgia, serif';
    var placed = PLANETS.map(function (p) { return { p: p, pos: position(p, t) }; });
    placed.forEach(function (o) { if (o.pos.y < sunY) drawPlanet(o.p, o.pos, t); });
    drawSun(t);
    placed.forEach(function (o) { if (o.pos.y >= sunY) drawPlanet(o.p, o.pos, t); });
  }

  // Wall-clock time keeps the planets where they were across page loads.
  function now() {
    return Date.now() / 1000;
  }

  function frame(stamp) {
    if (!running) {
      looping = false;
      return;
    }
    if (stamp - lastFrame >= 33) { // ~30 fps is plenty for this pace
      lastFrame = stamp;
      draw(now());
    }
    window.requestAnimationFrame(frame);
  }

  function start() {
    // Hidden on small screens (style.css) unless the page is hidden too.
    var visible = getComputedStyle(canvas).display !== 'none';
    running = visible && !reduceMotion;
    if (!visible) return;
    // The sky only needs redrawing when the window has changed.
    if (width !== window.innerWidth || height !== window.innerHeight || dpr !== (window.devicePixelRatio || 1)) {
      readColors();
      layout();
      drawSky();
    }
    draw(now());
    sky.classList.add('is-ready');
    canvas.classList.add('is-ready');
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
    root.classList.toggle('cosmos-only', on);
    var label = on ? 'Back to the page' : 'Show the background only';
    toggle.setAttribute('aria-pressed', String(on));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    start();
  }

  toggle.addEventListener('click', function () {
    setBackgroundOnly(!root.classList.contains('cosmos-only'));
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && root.classList.contains('cosmos-only')) setBackgroundOnly(false);
  });

  document.addEventListener('themechange', function () {
    readColors();
    if (!canvas.classList.contains('is-ready')) return;
    drawSky();
    draw(now());
  });

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(start, 150);
  });

  setBackgroundOnly(false);
})();
