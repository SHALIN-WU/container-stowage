import { buildLayout, expandPieces } from "./packer.js?v=2.2";
import { summarize } from "./parser.js?v=2.1";

/**
 * 櫃型規格集中在這裡，之後可依船公司資料改數字。
 * 一般櫃的內容積、載重、內徑維持原值。門高只供顯示，不參與能不能裝進。
 * 開頂只可超出櫃頂；平板可超出左右側與櫃頂。超出量超過下面的上限就不再試算。
 */
export const OOG_LIMITS = {
  otOverHeightCm: 200,
  frOverHeightCm: 200,
  frOverWidthPerSideCm: 150,
};

/**
 * 2027/01/01 新制貨重建議值。日後只改這裡。
 * 40 呎特殊櫃（40OT／40FR）因特殊板架 6 噸較重、空櫃也較重，另設 21 噸。
 * dual20TotalKg 是 40 呎板台載 2 個 20 呎櫃時，雙櫃含櫃重合計上限，只做提醒。
 * enabled 設成 false 時，配櫃和方案畫面都回到只用海運額定載重的算法。
 */
export const ROAD_LIMITS = {
  byCode: {
    "20GP": 18000,
    "20OT": 18000,
    "20FR": 18000,
    "40GP": 24000,
    "40HQ": 24000,
    "40OT": 21000,
    "40FR": 21000,
  },
  dual20TotalKg: 22000,
  enabled: true,
};

export const CONTAINERS = [
  {
    code: "20GP",
    name: "20呎櫃",
    kind: "general",
    cbm: 33.2,
    payloadKg: 28200,
    innerL: 589,
    innerW: 235,
    innerH: 239,
    doorW: 234,
    doorH: 228,
    overHeightCm: 0,
    overWidthCm: 0,
  },
  {
    code: "40GP",
    name: "40呎櫃",
    kind: "general",
    cbm: 67.7,
    payloadKg: 26700,
    innerL: 1203,
    innerW: 235,
    innerH: 239,
    doorW: 234,
    doorH: 228,
    overHeightCm: 0,
    overWidthCm: 0,
  },
  {
    code: "40HQ",
    name: "40呎高櫃",
    kind: "general",
    cbm: 76.3,
    payloadKg: 26500,
    innerL: 1203,
    innerW: 235,
    innerH: 269,
    doorW: 234,
    doorH: 258,
    overHeightCm: 0,
    overWidthCm: 0,
  },
  {
    code: "20OT",
    name: "20呎開頂櫃",
    kind: "ot",
    cbm: 32.5,
    payloadKg: 28180,
    innerL: 589,
    innerW: 235,
    innerH: 235,
    doorW: 234,
    doorH: 228,
    overHeightCm: OOG_LIMITS.otOverHeightCm,
    overWidthCm: 0,
  },
  {
    code: "40OT",
    name: "40呎開頂櫃",
    kind: "ot",
    cbm: 66.4,
    payloadKg: 26680,
    innerL: 1203,
    innerW: 235,
    innerH: 235,
    doorW: 234,
    doorH: 228,
    overHeightCm: OOG_LIMITS.otOverHeightCm,
    overWidthCm: 0,
  },
  {
    code: "20FR",
    name: "20呎平板櫃",
    kind: "fr",
    cbm: null,
    payloadKg: 31260,
    innerL: 594,
    innerW: 243,
    innerH: 223,
    doorW: null,
    doorH: null,
    overHeightCm: OOG_LIMITS.frOverHeightCm,
    overWidthCm: OOG_LIMITS.frOverWidthPerSideCm,
  },
  {
    code: "40FR",
    name: "40呎平板櫃",
    kind: "fr",
    cbm: null,
    payloadKg: 39300,
    innerL: 1206,
    innerW: 243,
    innerH: 196,
    doorW: null,
    doorH: null,
    overHeightCm: OOG_LIMITS.frOverHeightCm,
    overWidthCm: OOG_LIMITS.frOverWidthPerSideCm,
  },
];

const MAX_CONTAINERS = 12;
const FIT = 0.05;

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundKg(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatCm(value) {
  const rounded = Math.round((value + Number.EPSILON) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function planLabel(plan) {
  return plan.counts.map((part) => `${part.count} 個 ${part.name}（${part.code}）`).join(" ＋ ");
}

function generalContainers() {
  return CONTAINERS.filter((item) => item.kind === "general");
}

const warnedRoadCodes = new Set();

function roadLimitKg(container) {
  const code = String(container.code || "");
  const table = ROAD_LIMITS.byCode || {};
  if (Object.prototype.hasOwnProperty.call(table, code)) return table[code];
  if (!warnedRoadCodes.has(code)) {
    warnedRoadCodes.add(code);
    console.warn(`ROAD_LIMITS.byCode 沒有 ${code || "（空白代碼）"}，陸運限重改用海運額定 ${container.payloadKg} kg`);
  }
  return container.payloadKg;
}

function usablePayload(container) {
  const rated = container.payloadKg;
  if (!ROAD_LIMITS.enabled) return rated;
  const road = roadLimitKg(container);
  if (road == null) return rated;
  return Math.min(rated, road);
}

function roadMeta(counts, kg, rows, stackable, hosts) {
  if (!ROAD_LIMITS.enabled) return { roadEnabled: false };
  const classes = [];
  let has20 = false;
  for (const part of counts) {
    const code = String(part.code || "");
    if (code.startsWith("20")) has20 = true;
    const limitKg = roadLimitKg(part);
    if (limitKg == null || classes.some((item) => item.code === code)) continue;
    classes.push({ code, limitKg });
  }
  const containerCount = counts.reduce((sum, part) => sum + part.count, 0);
  const avgCargoKg = containerCount > 0 ? roundKg(kg / containerCount) : 0;
  const base = {
    roadEnabled: true,
    roadClasses: classes,
    avgCargoKg,
    has20,
    dual20TotalKg: ROAD_LIMITS.dual20TotalKg,
    roadOver: false,
    roadEstimate: false,
    roadBins: [],
  };
  if (Array.isArray(rows) && rows.length > 0) {
    const layout = buildLayout({ counts, hosts }, rows, { stackable });
    const roadBins = [];
    for (const bin of layout.containers) {
      const limitKg = roadLimitKg(bin);
      if (limitKg == null || !(bin.kg > limitKg + 0.01)) continue;
      roadBins.push({
        index: bin.index,
        code: bin.code,
        name: bin.name,
        kg: bin.kg,
        limitKg,
      });
    }
    return { ...base, roadOver: roadBins.length > 0, roadBins };
  }
  const strictLimit = classes.reduce((min, item) => Math.min(min, item.limitKg), Infinity);
  const roadOver = Number.isFinite(strictLimit) && avgCargoKg > strictLimit + 0.01;
  return { ...base, roadOver, roadEstimate: roadOver };
}

function enumerate(totalCbm, totalKg, floorCm2) {
  const found = [];
  const [a, b, c] = generalContainers();

  for (let n20 = 0; n20 <= MAX_CONTAINERS; n20 += 1) {
    for (let n40 = 0; n40 <= MAX_CONTAINERS; n40 += 1) {
      for (let nHq = 0; nHq <= MAX_CONTAINERS; nHq += 1) {
        const containerCount = n20 + n40 + nHq;
        if (containerCount === 0 || containerCount > MAX_CONTAINERS) continue;

        const capCbm = n20 * a.cbm + n40 * b.cbm + nHq * c.cbm;
        const capKg = n20 * usablePayload(a) + n40 * usablePayload(b) + nHq * usablePayload(c);
        const capFloor = n20 * a.innerL * a.innerW + n40 * b.innerL * b.innerW + nHq * c.innerL * c.innerW;
        if (capCbm + 1e-6 < totalCbm || capKg + 1e-6 < totalKg) continue;
        if (floorCm2 > 0 && capFloor + 1 < floorCm2) continue;

        const counts = [
          { ...a, count: n20 },
          { ...b, count: n40 },
          { ...c, count: nHq },
        ].filter((part) => part.count > 0);

        found.push({
          counts,
          containerCount,
          capCbm: round2(capCbm),
          capKg,
          capFloor,
          remainCbm: round2(capCbm - totalCbm),
          remainKg: roundKg(capKg - totalKg),
          signature: counts.map((part) => part.code).join("+"),
        });
      }
    }
  }

  found.sort((left, right) => {
    return (
      left.containerCount - right.containerCount ||
      left.remainCbm - right.remainCbm ||
      left.remainKg - right.remainKg ||
      left.signature.localeCompare(right.signature)
    );
  });

  return found;
}

function layoutHoldsAll(plan, rows, stackable) {
  if (!Array.isArray(rows) || rows.length === 0) return true;
  return buildLayout(plan, rows, { stackable }).unpacked.length === 0;
}

function pickGeneral(totalCbm, totalKg, floorCm2, rows, stackable) {
  const cbm = round2(Number(totalCbm) || 0);
  const kg = roundKg(Number(totalKg) || 0);
  const all = enumerate(cbm, kg, floorCm2);
  if (all.length === 0) return [];

  const picked = [];
  const usedSignatures = new Set();

  for (const plan of all) {
    if (usedSignatures.has(plan.signature)) continue;
    if (!layoutHoldsAll(plan, rows, stackable)) continue;
    usedSignatures.add(plan.signature);
    picked.push(plan);
    if (picked.length === 3) break;
  }

  if (picked.length < 3) {
    for (const plan of all) {
      const key = plan.counts.map((part) => `${part.code}:${part.count}`).join("|");
      if (picked.some((item) => item.counts.map((part) => `${part.code}:${part.count}`).join("|") === key)) {
        continue;
      }
      if (!layoutHoldsAll(plan, rows, stackable)) continue;
      picked.push(plan);
      if (picked.length === 3) break;
    }
  }

  return picked.map((plan, index) => ({
    ...plan,
    ...roadMeta(plan.counts, kg, rows, stackable),
    id: plan.counts.map((part) => `${part.code}x${part.count}`).join("+"),
    recommended: index === 0,
    volumeUse: plan.capCbm > 0 ? cbm / plan.capCbm : 0,
    weightUse: plan.capKg > 0 ? kg / plan.capKg : 0,
    floorUse: floorCm2 > 0 && plan.capFloor > 0 ? floorCm2 / plan.capFloor : null,
    remainFloorM2: floorCm2 > 0 ? round2((plan.capFloor - floorCm2) / 10000) : null,
  }));
}

function envelope() {
  const general = generalContainers();
  return {
    l: Math.max(...general.map((item) => item.innerL)),
    w: Math.max(...general.map((item) => item.innerW)),
    h: Math.max(...general.map((item) => item.innerH)),
  };
}

function orientationsOf(piece) {
  const triples = piece.tippable
    ? [
        [piece.l, piece.w, piece.h],
        [piece.w, piece.l, piece.h],
        [piece.l, piece.h, piece.w],
        [piece.h, piece.l, piece.w],
        [piece.w, piece.h, piece.l],
        [piece.h, piece.w, piece.l],
      ]
    : [
        [piece.l, piece.w, piece.h],
        [piece.w, piece.l, piece.h],
      ];
  const seen = new Set();
  const list = [];
  for (const [l, w, h] of triples) {
    const key = `${l}|${w}|${h}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ l, w, h });
  }
  return list;
}

function fitsDims(orientation, container) {
  const maxW = container.innerW + (container.overWidthCm || 0) * 2;
  const maxH = container.innerH + (container.overHeightCm || 0);
  return orientation.l <= container.innerL + FIT && orientation.w <= maxW + FIT && orientation.h <= maxH + FIT;
}

function readyFor(options, containers, kg) {
  return options.filter((item) => containers.some((container) => fitsDims(item, container) && kg <= container.payloadKg + 0.01));
}

function classifyPiece(piece) {
  const box = envelope();
  const upright = orientationsOf({ ...piece, tippable: false });
  const turned = orientationsOf({ ...piece, tippable: true });
  const fitsGeneral = (options) => options.some((item) => item.l <= box.l + FIT && item.w <= box.w + FIT && item.h <= box.h + FIT);
  if (fitsGeneral(upright) || (piece.tippable && fitsGeneral(turned))) return { kind: "fit" };

  const ots = CONTAINERS.filter((item) => item.kind === "ot");
  const frs = CONTAINERS.filter((item) => item.kind === "fr");
  const uprightWorks = readyFor(upright, ots, piece.kg).length > 0 || readyFor(upright, frs, piece.kg).length > 0;
  const options = uprightWorks || !piece.tippable ? upright : turned;
  const otDims = options.filter((item) => item.w <= box.w + FIT && item.l <= box.l + FIT && ots.some((container) => fitsDims(item, container)));
  const otReady = otDims.filter((item) => ots.some((container) => fitsDims(item, container) && piece.kg <= container.payloadKg + 0.01));
  if (otReady.length > 0) {
    const best = otReady.reduce((left, right) => (left.h <= right.h ? left : right));
    return { kind: "ot", text: `超高 ${formatCm(Math.max(0, best.h - box.h))} cm` };
  }

  const frReady = readyFor(options, frs, piece.kg);
  if (frReady.length > 0) {
    const scored = frReady
      .map((item) => ({
        item,
        widthExcess: Math.max(0, item.w - box.w),
        heightExcess: Math.max(0, item.h - box.h),
      }))
      .sort((left, right) => left.widthExcess - right.widthExcess || left.heightExcess - right.heightExcess);
    const best = scored[0];
    const parts = [];
    if (best.widthExcess > FIT) parts.push(`超寬 ${formatCm(best.widthExcess)} cm`);
    if (best.heightExcess > FIT) parts.push(`超高 ${formatCm(best.heightExcess)} cm`);
    const text = parts.join("、") || "放不進一般櫃";
    return { kind: "fr", text: otDims.length > 0 ? `${text}，開頂載重不足` : text };
  }

  const longest = Math.max(piece.l, piece.w, piece.h);
  const maxLength = Math.max(...CONTAINERS.map((item) => item.innerL));
  if (longest > maxLength + FIT) return { kind: "impossible", text: "超長，開頂與平板的內長也放不下" };
  return { kind: "impossible", text: "超出開頂或平板的試算上限" };
}

function formatIdList(ids) {
  if (ids.length <= 4) return ids.join("、");
  return `${ids.slice(0, 3).join("、")} 等 ${ids.length}`;
}

function formatReasons(items) {
  const groups = new Map();
  for (const item of items) {
    const list = groups.get(item.text) || [];
    list.push(item.id);
    groups.set(item.text, list);
  }
  return [...groups].map(([text, ids]) => `第 ${formatIdList(ids)} 件${text}`);
}

function analyze(rows) {
  const { pieces } = expandPieces(rows);
  const kindByRow = new Map();
  const reasonItems = [];
  for (const piece of pieces) {
    const issue = classifyPiece(piece);
    if (!kindByRow.has(piece.rowIndex)) kindByRow.set(piece.rowIndex, issue.kind);
    if (issue.kind !== "fit") reasonItems.push({ id: piece.id, text: issue.text, kind: issue.kind });
  }
  const normal = [];
  const oog = [];
  rows.forEach((row, index) => {
    const kind = kindByRow.get(index);
    if (kind === "fit") normal.push(row);
    else if (kind === "ot" || kind === "fr") oog.push(row);
  });
  return {
    normal,
    oog,
    reasonItems,
    oogKind: reasonItems.some((item) => item.kind === "fr") ? "fr" : "ot",
  };
}

function enumerateTyped(rows, stackable, types) {
  const summary = summarize(rows);
  const cbm = round2(summary.cbm);
  const kg = roundKg(summary.kg);
  const floorCm2 = stackable ? 0 : Math.max(0, summary.floorCm2);
  const [a, b] = types;
  const found = [];

  for (let nA = 0; nA <= MAX_CONTAINERS; nA += 1) {
    for (let nB = 0; nB <= MAX_CONTAINERS; nB += 1) {
      const containerCount = nA + nB;
      if (containerCount === 0 || containerCount > MAX_CONTAINERS) continue;
      const capKg = nA * usablePayload(a) + nB * usablePayload(b);
      if (capKg + 1e-6 < kg) continue;
      const capFloor = nA * a.innerL * a.innerW + nB * b.innerL * b.innerW;
      if (floorCm2 > 0 && capFloor + 1 < floorCm2) continue;
      const counts = [
        { ...a, count: nA },
        { ...b, count: nB },
      ].filter((part) => part.count > 0);
      const plan = {
        counts,
        containerCount,
        capCbm: round2(nA * (Number(a.cbm) || 0) + nB * (Number(b.cbm) || 0)),
        capKg,
        capFloor,
        remainCbm: round2(nA * (Number(a.cbm) || 0) + nB * (Number(b.cbm) || 0) - cbm),
        remainKg: roundKg(capKg - kg),
        signature: counts.map((part) => part.code).join("+"),
      };
      if (!layoutHoldsAll(plan, rows, stackable)) continue;
      found.push(plan);
    }
  }

  found.sort((left, right) => {
    const leftOver = left.remainCbm < -0.05 ? 1 : 0;
    const rightOver = right.remainCbm < -0.05 ? 1 : 0;
    return (
      left.containerCount - right.containerCount ||
      leftOver - rightOver ||
      left.remainCbm - right.remainCbm ||
      left.remainKg - right.remainKg ||
      left.signature.localeCompare(right.signature)
    );
  });
  return found;
}

function measureCounts(counts, rows, stackable, hosts) {
  const summary = summarize(rows);
  const cbm = round2(summary.cbm);
  const kg = roundKg(summary.kg);
  const floorCm2 = stackable ? 0 : Math.max(0, summary.floorCm2);
  const capCbm = counts.reduce((sum, part) => sum + part.count * (Number(part.cbm) || 0), 0);
  const capKg = capKgWithHosts(counts, hosts);
  const capFloor = counts.reduce((sum, part) => sum + part.count * part.innerL * part.innerW, 0);
  return {
    counts,
    containerCount: counts.reduce((sum, part) => sum + part.count, 0),
    capCbm: round2(capCbm),
    capKg,
    capFloor,
    remainCbm: round2(capCbm - cbm),
    remainKg: roundKg(capKg - kg),
    signature: counts.map((part) => part.code).join("+"),
    cbm,
    kg,
    floorCm2,
  };
}

function present(counts, index, rows, stackable, reasonItems, hosts) {
  const plan = measureCounts(counts, rows, stackable, hosts);
  const shown = {
    ...plan,
    ...roadMeta(counts, plan.kg, rows, stackable, hosts),
    id: counts.map((part) => `${part.code}x${part.count}`).join("+"),
    recommended: index === 0,
    volumeUse: plan.capCbm > 0 ? plan.cbm / plan.capCbm : 0,
    weightUse: plan.capKg > 0 ? plan.kg / plan.capKg : 0,
    floorUse: plan.floorCm2 > 0 && plan.capFloor > 0 ? plan.floorCm2 / plan.capFloor : null,
    remainFloorM2: plan.floorCm2 > 0 ? round2((plan.capFloor - plan.floorCm2) / 10000) : null,
    reasons: formatReasons(reasonItems),
  };
  if (hosts && hosts.length) shown.hosts = hosts;
  if (counts.some((part) => part.kind === "fr")) {
    shown.spaceByDiagram = true;
    shown.volumeUse = null;
  }
  return shown;
}

function withReasons(plans, reasonItems) {
  const reasons = formatReasons(reasonItems);
  return plans.map((plan, index) => ({ ...plan, recommended: index === 0, reasons }));
}

function suggestOutOfGauge(rows, stackable) {
  const { normal, oog, reasonItems, oogKind } = analyze(rows);
  if (reasonItems.length === 0) return [];
  if (oog.length === 0) {
    if (normal.length === 0) return [];
    const summary = summarize(normal);
    const floorCm2 = stackable ? 0 : summary.floorCm2;
    return withReasons(pickGeneral(summary.cbm, summary.kg, floorCm2, normal, stackable), reasonItems);
  }

  const summary = normal.length ? summarize(normal) : null;
  const generals = summary
    ? pickGeneral(summary.cbm, summary.kg, stackable ? 0 : summary.floorCm2, normal, stackable)
    : [];
  if (normal.length > 0 && generals.length === 0) return [];

  const types = CONTAINERS.filter((item) => item.kind === oogKind);
  const specials = enumerateTyped(oog, stackable, types);
  const packable = [...normal, ...oog];
  const anchor = generals[0] || null;
  const mixed = [];
  for (const special of specials) {
    const counts = [...(anchor ? anchor.counts : []), ...special.counts];
    const raw = measureCounts(counts, packable, stackable);
    if (!layoutHoldsAll(raw, packable, stackable)) continue;
    mixed.push(raw);
  }

  const pool = [];
  const seen = new Set();
  const addPlan = (plan) => {
    if (!plan || seen.has(plan.signature)) return;
    seen.add(plan.signature);
    pool.push(plan);
  };
  if (mixed.length > 0) {
    for (const plan of mixed) addPlan(plan);
    if (normal.length > 0) {
      for (const plan of enumerateTyped(packable, stackable, types)) addPlan(plan);
    }
  } else {
    for (const plan of enumerateTyped(packable, stackable, types)) addPlan(plan);
  }
  pool.sort(compareLoaded);

  return pool.slice(0, 3).map((plan, index) => present(plan.counts, index, packable, stackable, reasonItems));
}

function keepsGeneralCargo(plan) {
  return plan.counts.some((part) => part.kind === "general") ? 0 : 1;
}

function compareLoaded(left, right) {
  const leftOver = left.remainCbm < -0.05 ? 1 : 0;
  const rightOver = right.remainCbm < -0.05 ? 1 : 0;
  return (
    left.containerCount - right.containerCount ||
    keepsGeneralCargo(left) - keepsGeneralCargo(right) ||
    leftOver - rightOver ||
    left.remainCbm - right.remainCbm ||
    left.remainKg - right.remainKg ||
    left.signature.localeCompare(right.signature)
  );
}

function cbmRank(container) {
  return container.cbm == null ? Number.POSITIVE_INFINITY : container.cbm;
}

function admissibleContainers(piece) {
  const issue = classifyPiece(piece);
  const pool =
    issue.kind === "fit"
      ? generalContainers()
      : issue.kind === "ot"
        ? CONTAINERS.filter((item) => item.kind === "ot")
        : issue.kind === "fr"
          ? CONTAINERS.filter((item) => item.kind === "fr")
          : [];
  if (pool.length === 0) return [];
  const options = orientationsOf(piece);
  return pool.filter(
    (container) => piece.kg <= container.payloadKg + 0.01 && options.some((orientation) => fitsDims(orientation, container))
  );
}

function pieceHostChoices(piece) {
  const fits = admissibleContainers(piece);
  if (fits.length === 0) return [];
  const bestLimit = Math.max(...fits.map((container) => roadLimitKg(container)));
  if (!(piece.kg > bestLimit + 0.01)) return [];
  return fits
    .filter((container) => roadLimitKg(container) === bestLimit)
    .sort((left, right) => cbmRank(left) - cbmRank(right) || left.code.localeCompare(right.code));
}

function hostRecord(piece, container) {
  return {
    code: container.code,
    pieceId: piece.id,
    kg: piece.kg,
    rowIndex: piece.rowIndex,
  };
}

function hostVariants(choices) {
  if (choices.length === 1) return choices[0].options.map((container) => [hostRecord(choices[0].piece, container)]);
  return [choices.map((item) => hostRecord(item.piece, item.options[0]))];
}

function rowsWithoutHostPieces(rows, pieces) {
  const drop = new Map();
  for (const piece of pieces) drop.set(piece.rowIndex, (drop.get(piece.rowIndex) || 0) + 1);
  const kept = [];
  rows.forEach((row, index) => {
    const used = drop.get(index) || 0;
    if (used <= 0) {
      kept.push(row);
      return;
    }
    const left = Number(row.qty) - used;
    if (left > 0.001) kept.push({ ...row, qty: String(left) });
  });
  return kept;
}

function groupHostCounts(hosts) {
  const counts = [];
  for (const host of hosts) {
    const container = CONTAINERS.find((item) => item.code === host.code);
    const found = counts.find((part) => part.code === host.code);
    if (found) found.count += 1;
    else counts.push({ ...container, count: 1 });
  }
  return counts;
}

function mergeCounts(hostParts, restParts) {
  const counts = hostParts.map((part) => ({ ...part }));
  for (const part of restParts) {
    const found = counts.find((item) => item.code === part.code);
    if (found) found.count += part.count;
    else counts.push({ ...part });
  }
  return counts;
}

function capKgWithHosts(counts, hosts) {
  const pending = (hosts || []).map((host) => ({ code: host.code, kg: host.kg }));
  let cap = 0;
  for (const part of counts) {
    for (let index = 0; index < part.count; index += 1) {
      const hostIndex = pending.findIndex((host) => host.code === part.code);
      if (hostIndex >= 0) {
        cap += Math.min(part.payloadKg, pending[hostIndex].kg);
        pending.splice(hostIndex, 1);
      } else cap += usablePayload(part);
    }
  }
  return cap;
}

function formatRoadKg(value) {
  return Number(value || 0).toLocaleString("zh-Hant", { maximumFractionDigits: 2 });
}

export function formatRoadOverLine(bin) {
  const over = roundKg(Number(bin.kg) - Number(bin.limitKg));
  return `第 ${bin.index} 櫃 ${bin.code} 實際 ${formatRoadKg(bin.kg)} kg，超過陸運限重 ${formatRoadKg(over)} kg`;
}

function planWithHosts(rows, stackable) {
  if (!ROAD_LIMITS.enabled) return null;
  const { pieces } = expandPieces(rows);
  const choices = [];
  for (const piece of pieces) {
    const options = pieceHostChoices(piece);
    if (options.length > 0) choices.push({ piece, options });
  }
  if (choices.length === 0) return null;

  const variants = hostVariants(choices);
  const restRows = rowsWithoutHostPieces(
    rows,
    choices.map((item) => item.piece)
  );
  const reasonItems = analyze(rows).reasonItems;
  const restSummary = restRows.length ? summarize(restRows) : { cbm: 0, kg: 0, floorCm2: 0 };
  const restHasCargo = restSummary.cbm > 0 || restSummary.kg > 0;
  let restPlans = [];
  if (restHasCargo) {
    restPlans = suggestPlans(restSummary.cbm, restSummary.kg, {
      stackable,
      floorCm2: stackable ? 0 : restSummary.floorCm2,
      rows: restRows,
    });
    if (restPlans.length === 0) return [];
  }

  const pool = [];
  const seen = new Set();
  const bases = restHasCargo ? restPlans : [null];
  for (const hosts of variants) {
    const hostParts = groupHostCounts(hosts);
    for (const rest of bases) {
      const counts = rest ? mergeCounts(hostParts, rest.counts) : hostParts;
      const key = counts.map((part) => `${part.code}x${part.count}`).join("+");
      if (seen.has(key)) continue;
      const draft = measureCounts(counts, rows, stackable, hosts);
      draft.hosts = hosts;
      if (!layoutHoldsAll(draft, rows, stackable)) continue;
      seen.add(key);
      pool.push(draft);
    }
  }
  pool.sort(compareLoaded);
  return pool.slice(0, 3).map((plan, index) => present(plan.counts, index, rows, stackable, reasonItems, plan.hosts));
}

export function suggestPlans(totalCbm, totalKg, options = {}) {
  const cbm = round2(Number(totalCbm) || 0);
  const kg = roundKg(Number(totalKg) || 0);
  const stackable = options.stackable !== false;
  const floorCm2 = stackable ? 0 : Math.max(0, Number(options.floorCm2) || 0);
  if (!(cbm > 0) && !(kg > 0)) return [];

  const rows = Array.isArray(options.rows) ? options.rows : null;
  if (rows && rows.length > 0) {
    const hosted = planWithHosts(rows, stackable);
    if (hosted) return hosted;
    if (analyze(rows).reasonItems.length > 0) return suggestOutOfGauge(rows, stackable);
  }
  return pickGeneral(cbm, kg, floorCm2, rows, stackable);
}

export function unplannedNote(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const stackable = options.stackable !== false;
  const { normal, oog, reasonItems } = analyze(rows);
  if (reasonItems.length === 0) return "";
  const lines = [formatReasons(reasonItems).join("；")];
  if (normal.length > 0 && oog.length > 0) {
    const summary = summarize(normal);
    const plans = pickGeneral(summary.cbm, summary.kg, stackable ? 0 : summary.floorCm2, normal, stackable);
    if (plans.length === 0) lines.push("其餘一般貨超過 12 個櫃子的粗算範圍");
  }
  return `${lines.join("。")}。`;
}
