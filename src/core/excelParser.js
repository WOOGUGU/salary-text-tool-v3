import * as XLSX from 'xlsx'

function readWorkbook(data, fileName) {
  try {
    return XLSX.read(data, { type: 'array' })
  } catch (err) {
    throw new Error(`读取 "${fileName}" 失败: ${err.message}`)
  }
}

export function getSheetNames(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result)
        const workbook = readWorkbook(data, file.name)
        resolve(workbook.SheetNames)
      } catch (err) {
        reject(err)
      }
    }
    reader.onerror = () => reject(new Error(`读取 "${file.name}" 失败`))
    reader.readAsArrayBuffer(file)
  })
}

export function parseExcelFile(file, sheetName) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result)
        const workbook = readWorkbook(data, file.name)
        const name = sheetName || workbook.SheetNames[0]
        const sheet = workbook.Sheets[name]
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' })
        const headers = rows.length > 0 ? Object.keys(rows[0]) : []
        resolve({
          rows,
          headers,
          fileName: file.name,
          sheetNames: workbook.SheetNames,
          activeSheet: name,
        })
      } catch (err) {
        reject(err)
      }
    }
    reader.onerror = () => reject(new Error(`读取 "${file.name}" 失败`))
    reader.readAsArrayBuffer(file)
  })
}

export function exportToExcel(rows, fileName = 'output.xlsx') {
  const sheet = XLSX.utils.json_to_sheet(rows)
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1')
  XLSX.writeFile(workbook, fileName)
}

export function getColumnStats(rows, header) {
  const values = rows.map((r) => r[header])
  let numericCount = 0
  let emptyCount = 0
  let stringCount = 0
  for (const v of values) {
    if (v === '' || v === null || v === undefined) {
      emptyCount++
    } else if (typeof v === 'number' || !isNaN(Number(v))) {
      numericCount++
    } else {
      stringCount++
    }
  }
  return { total: values.length, numericCount, emptyCount, stringCount }
}
