/* =========================================================
   Lille QR-kode-generator (byte-tilstand, fejlkorrektion M).
   Bygget efter QR-standarden (ISO/IEC 18004), uden eksterne biblioteker.
   Brug: QR.toSvg('https://…') -> SVG-streng
   ========================================================= */
var QR = (function () {
  'use strict';

  // Fejlkorrektion: kodeord pr. blok og antal blokke, indeks = version.
  // M bruges normalt; L (mindre fejlkorrektion, mere plads) bruges, når det
  // giver en mindre og dermed lettere scanbar kode.
  var LEVELS = {
    M: {
      format: 0,
      eccPerBlock: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
      numBlocks: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    },
    L: {
      format: 1,
      eccPerBlock: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
      numBlocks: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    },
  };
  // M foretrækkes, medmindre L kan klare sig med en mindre version
  var M_MAX_VERSION_BEFORE_L = 10;

  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

  function numRawDataModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function numDataCodewords(ver, level) {
    return Math.floor(numRawDataModules(ver) / 8) - level.eccPerBlock[ver] * level.numBlocks[ver];
  }

  // Mindste version, der kan rumme `byteCount` bytes, eller 0 hvis ingen kan
  function smallestVersion(byteCount, level) {
    for (var ver = 1; ver <= 40; ver++) {
      var ccBits = ver < 10 ? 8 : 16;
      if (4 + ccBits + byteCount * 8 <= numDataCodewords(ver, level) * 8) return ver;
    }
    return 0;
  }

  // ---------- Reed-Solomon over GF(2^8) ----------
  function rsMultiply(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < result.length; j++) {
        result[j] = rsMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = rsMultiply(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ result.shift();
      result.push(0);
      divisor.forEach(function (coef, i) { result[i] ^= rsMultiply(coef, factor); });
    });
    return result;
  }

  function utf8Bytes(text) {
    var bin = unescape(encodeURIComponent(text));
    var out = [];
    for (var i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
    return out;
  }

  // ---------- Kodning ----------
  function encode(text) {
    var data = utf8Bytes(text);

    var level = LEVELS.M;
    var ver = smallestVersion(data.length, LEVELS.M);
    var verL = smallestVersion(data.length, LEVELS.L);
    if (verL && (!ver || (ver > M_MAX_VERSION_BEFORE_L && verL < ver))) {
      level = LEVELS.L;
      ver = verL;
    }
    if (!ver) throw new Error('Teksten er for lang til en QR-kode');
    var ccBits = ver < 10 ? 8 : 16;

    // Databits: tilstand (byte) + længde + data + afslutning + udfyldning
    var bits = [];
    function append(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    append(4, 4);
    append(data.length, ccBits);
    data.forEach(function (b) { append(b, 8); });
    var capBits = numDataCodewords(ver, level) * 8;
    append(0, Math.min(4, capBits - bits.length));
    append(0, (8 - (bits.length % 8)) % 8);
    for (var pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) append(pad, 8);

    var dataCw = [];
    for (var i = 0; i < bits.length; i += 8) {
      var byte = 0;
      for (var j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCw.push(byte);
    }

    var codewords = addEccAndInterleave(dataCw, ver, level);
    return buildMatrix(codewords, ver, level);
  }

  function addEccAndInterleave(data, ver, level) {
    var numBlocks = level.numBlocks[ver];
    var eccLen = level.eccPerBlock[ver];
    var rawCw = Math.floor(numRawDataModules(ver) / 8);
    var numShort = numBlocks - (rawCw % numBlocks);
    var shortLen = Math.floor(rawCw / numBlocks);
    var divisor = rsDivisor(eccLen);

    var blocks = [];
    for (var i = 0, k = 0; i < numBlocks; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, divisor);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }

    var result = [];
    for (var n = 0; n < blocks[0].length; n++) {
      for (var b = 0; b < blocks.length; b++) {
        if (n !== shortLen - eccLen || b >= numShort) result.push(blocks[b][n]);
      }
    }
    return result;
  }

  // ---------- Matrix ----------
  function buildMatrix(codewords, ver, level) {
    var size = ver * 4 + 17;
    var modules = [], isFn = [];
    for (var r = 0; r < size; r++) {
      modules.push(new Array(size).fill(false));
      isFn.push(new Array(size).fill(false));
    }
    function setFn(x, y, dark) { modules[y][x] = dark; isFn[y][x] = true; }

    // Timing-mønstre
    for (var i = 0; i < size; i++) {
      setFn(6, i, i % 2 === 0);
      setFn(i, 6, i % 2 === 0);
    }

    // Søgemønstre i tre hjørner (inkl. hvid kant)
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          var x = cx + dx, y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) setFn(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);

    // Justeringsmønstre
    var pos = alignmentPositions(ver, size);
    var na = pos.length;
    for (var a = 0; a < na; a++) {
      for (var b = 0; b < na; b++) {
        if ((a === 0 && b === 0) || (a === 0 && b === na - 1) || (a === na - 1 && b === 0)) continue;
        for (var dy2 = -2; dy2 <= 2; dy2++) {
          for (var dx2 = -2; dx2 <= 2; dx2++) {
            setFn(pos[a] + dx2, pos[b] + dy2, Math.max(Math.abs(dx2), Math.abs(dy2)) !== 1);
          }
        }
      }
    }

    function drawFormat(mask) {
      var data = (level.format << 3) | mask;
      var rem = data;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((data << 10) | rem) ^ 0x5412;
      for (var j = 0; j <= 5; j++) setFn(8, j, getBit(bits, j));
      setFn(8, 7, getBit(bits, 6));
      setFn(8, 8, getBit(bits, 7));
      setFn(7, 8, getBit(bits, 8));
      for (var k = 9; k < 15; k++) setFn(14 - k, 8, getBit(bits, k));
      for (var m = 0; m < 8; m++) setFn(size - 1 - m, 8, getBit(bits, m));
      for (var n = 8; n < 15; n++) setFn(8, size - 15 + n, getBit(bits, n));
      setFn(8, size - 8, true);
    }

    drawFormat(0); // reserverer områderne – overskrives senere

    if (ver >= 7) {
      var rem = ver;
      for (var v = 0; v < 12; v++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var vbits = (ver << 12) | rem;
      for (var q = 0; q < 18; q++) {
        var color = getBit(vbits, q);
        var aa = size - 11 + (q % 3), bb = Math.floor(q / 3);
        setFn(aa, bb, color);
        setFn(bb, aa, color);
      }
    }

    // Placér data i zigzag
    var bitIndex = 0, total = codewords.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var jj = 0; jj < 2; jj++) {
          var x = right - jj;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!isFn[y][x] && bitIndex < total) {
            modules[y][x] = getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
            bitIndex++;
          }
        }
      }
    }

    function applyMask(mask) {
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          if (isFn[y][x]) continue;
          var invert;
          switch (mask) {
            case 0: invert = (x + y) % 2 === 0; break;
            case 1: invert = y % 2 === 0; break;
            case 2: invert = x % 3 === 0; break;
            case 3: invert = (x + y) % 3 === 0; break;
            case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
            case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
            case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
            default: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
          }
          if (invert) modules[y][x] = !modules[y][x];
        }
      }
    }

    // Vælg den maske, der giver det mest læsbare mønster
    var bestMask = 0, bestPenalty = Infinity;
    for (var mk = 0; mk < 8; mk++) {
      applyMask(mk);
      drawFormat(mk);
      var p = penalty(modules, size);
      if (p < bestPenalty) { bestPenalty = p; bestMask = mk; }
      applyMask(mk); // XOR igen = fortryd
    }
    applyMask(bestMask);
    drawFormat(bestMask);

    return modules;
  }

  function alignmentPositions(ver, size) {
    if (ver === 1) return [];
    var numAlign = Math.floor(ver / 7) + 2;
    var step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
    var result = [6];
    for (var pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  // Forenklet straf-beregning (regel 1, 2 og 4 fra standarden)
  function penalty(m, size) {
    var score = 0, dark = 0;
    for (var y = 0; y < size; y++) {
      var runRow = 1, runCol = 1;
      for (var x = 0; x < size; x++) {
        if (m[y][x]) dark++;
        if (x > 0) {
          if (m[y][x] === m[y][x - 1]) { runRow++; if (runRow === 5) score += 3; else if (runRow > 5) score++; } else runRow = 1;
          if (m[x][y] === m[x - 1][y]) { runCol++; if (runCol === 5) score += 3; else if (runCol > 5) score++; } else runCol = 1;
        }
        if (x < size - 1 && y < size - 1) {
          var c = m[y][x];
          if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
        }
      }
    }
    var total = size * size;
    var k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    score += Math.max(k, 0) * 10;
    return score;
  }

  // ---------- SVG ----------
  function toSvg(text, opts) {
    opts = opts || {};
    var dark = opts.dark || '#14102a';
    var light = opts.light || '#ffffff';
    var border = opts.border == null ? 4 : opts.border;
    var m = encode(text);
    var size = m.length, dim = size + border * 2;
    var path = '';
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (m[y][x]) path += 'M' + (x + border) + ',' + (y + border) + 'h1v1h-1z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim +
      '" shape-rendering="crispEdges" role="img" aria-label="QR-kode">' +
      '<rect width="100%" height="100%" fill="' + light + '"/>' +
      '<path d="' + path + '" fill="' + dark + '"/></svg>';
  }

  return { encode: encode, toSvg: toSvg };
})();
