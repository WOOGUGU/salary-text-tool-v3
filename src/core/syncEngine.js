import { calculateFormula } from './formulaEngine.js'
import { buildIndexMap } from './dataMatcher.js'

export function applySync(sourceRows, targetRows, sourceKeyCol, targetKeyCol, mappings, direction) {
  const targetIndex = buildIndexMap(targetRows, targetKeyCol)
  const changes = []

  for (const sourceRow of sourceRows) {
    const key = String(sourceRow[sourceKeyCol] ?? '')
    const targetIdx = targetIndex.map.get(key)
    if (targetIdx === undefined) continue

    const targetRow = targetRows[targetIdx]
    for (const mapping of mappings) {
      const targetCol = direction === 'A->B' ? mapping.targetCol : mapping.sourceCol
      const sourceCol = direction === 'A->B' ? mapping.sourceCol : mapping.targetCol

      if (!targetCol || !sourceCol) continue

      if (mapping.type === 'simple') {
        const newVal = sourceRow[sourceCol] ?? ''
        const oldVal = targetRow[targetCol] ?? ''
        if (String(newVal) !== String(oldVal)) {
          targetRow[targetCol] = newVal
          changes.push({ key, col: targetCol, oldVal, newVal })
        }
      } else if (mapping.type === 'formula') {
        const sourceResult = calculateFormula(mapping.formula, sourceRow)
        const oldVal = targetRow[targetCol] ?? ''
        if (sourceResult.success) {
          if (Number(oldVal) !== sourceResult.value) {
            targetRow[targetCol] = sourceResult.value
            changes.push({ key, col: targetCol, oldVal, newVal: sourceResult.value })
          }
        }
      }
    }
  }

  return { changes, targetRows }
}

export function computeComparison(sourceRows, targetRows, sourceKeyCol, targetKeyCol, mappings) {
  const targetIndex = buildIndexMap(targetRows, targetKeyCol)
  const results = []

  for (const sourceRow of sourceRows) {
    const key = String(sourceRow[sourceKeyCol] ?? '')
    const targetIdx = targetIndex.map.get(key)
    if (targetIdx === undefined) {
      results.push({ key, row: sourceRow, status: 'only_in_source', diffs: [] })
      continue
    }

    const targetRow = targetRows[targetIdx]
    const diffs = []

    for (const mapping of mappings) {
      let sourceVal
      let targetVal
      let sourceCol
      let targetCol

      if (mapping.type === 'simple') {
        sourceCol = mapping.sourceCol
        targetCol = mapping.targetCol
        sourceVal = sourceRow[sourceCol] ?? ''
        targetVal = targetRow[targetCol] ?? ''
      } else if (mapping.type === 'formula') {
        sourceCol = null
        targetCol = mapping.targetCol
        const result = calculateFormula(mapping.formula, sourceRow)
        if (result.success) {
          sourceVal = result.value
          targetVal = targetRow[targetCol] ?? ''
        } else {
          diffs.push({
            sourceCol: null,
            targetCol: mapping.targetCol,
            sourceVal: result.error,
            targetVal: targetRow[mapping.targetCol] ?? '',
            status: 'error',
          })
          continue
        }
      }

      if (String(sourceVal) !== String(targetVal)) {
        diffs.push({ sourceCol, targetCol, sourceVal, targetVal, status: 'mismatch' })
      } else {
        diffs.push({ sourceCol, targetCol, sourceVal, targetVal, status: 'match' })
      }
    }

    results.push({
      key,
      row: sourceRow,
      targetRow,
      status: diffs.some(d => d.status === 'error') ? 'error' : diffs.some(d => d.status === 'mismatch') ? 'diff' : 'same',
      diffs,
    })
  }

  return results
}
