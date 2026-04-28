export function buildIndexMap(rows, keyColumn) {
  const map = new Map()
  const duplicates = []
  for (let i = 0; i < rows.length; i++) {
    const key = String(rows[i][keyColumn] ?? '').trim()
    if (!key) continue
    if (map.has(key)) {
      duplicates.push({ key, rowA: map.get(key), rowB: i })
    } else {
      map.set(key, i)
    }
  }
  return { map, duplicates }
}

export function matchRows(tableA, keyA, tableB, keyB) {
  const indexA = buildIndexMap(tableA.rows, keyA)
  const indexB = buildIndexMap(tableB.rows, keyB)

  const allDuplicates = [
    ...indexA.duplicates.map(d => ({ ...d, table: 'A', column: keyA })),
    ...indexB.duplicates.map(d => ({ ...d, table: 'B', column: keyB })),
  ]

  const matched = []
  const onlyInA = []
  const onlyInB = []

  for (const [key, idxA] of indexA.map) {
    if (indexB.map.has(key)) {
      matched.push({ key, idxA, idxB: indexB.map.get(key) })
    } else {
      onlyInA.push({ key, idxA })
    }
  }

  for (const [key, idxB] of indexB.map) {
    if (!indexA.map.has(key)) {
      onlyInB.push({ key, idxB })
    }
  }

  return {
    matched,
    onlyInA,
    onlyInB,
    duplicates: allDuplicates,
    totalKeys: new Set([...indexA.map.keys(), ...indexB.map.keys()]).size,
  }
}

export function compareCells(rowA, rowB, mappings) {
  const diffs = []
  for (const mapping of mappings) {
    if (mapping.type === 'simple') {
      const valA = rowA[mapping.sourceCol] ?? ''
      const valB = rowB[mapping.targetCol] ?? ''
      if (String(valA) !== String(valB)) {
        diffs.push({
          type: 'mismatch',
          sourceCol: mapping.sourceCol,
          targetCol: mapping.targetCol,
          valA,
          valB,
        })
      }
    }
  }
  return diffs
}
