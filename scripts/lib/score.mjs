// One scoring rubric for every pixel comparison (visual-diff, align-diff, motion frames),
// so the same pair of screenshots can never get two different grades.

// Per-pixel difference in [0, 1]: mean absolute delta over the four RGBA channels.
export function pixelDelta(dr, dg, db, da = 0) {
  return (dr + dg + db + da) / 1020;
}

// diffRatio: share of pixels whose delta exceeds the threshold. meanAbsDiff: mean delta.
export function scoreFromDiff(diffRatio, meanAbsDiff) {
  if (diffRatio <= 0.01 && meanAbsDiff <= 0.01) return 5;
  if (diffRatio <= 0.04 && meanAbsDiff <= 0.025) return 4.5;
  if (diffRatio <= 0.08 && meanAbsDiff <= 0.05) return 4;
  if (diffRatio <= 0.16 && meanAbsDiff <= 0.08) return 3;
  if (diffRatio <= 0.3 && meanAbsDiff <= 0.14) return 2;
  return 1;
}
