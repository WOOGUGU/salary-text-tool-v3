import * as XLSX from 'xlsx'
import { decryptOfficeFile, isEncrypted } from './officeDecrypt.js'

export class PasswordRequiredError extends Error {
  constructor(fileName) {
    super(`"${fileName}" 需要密码才能打开`)
    this.name = 'PasswordRequiredError'
  }
}

async function readWorkbook(data, password, fileName) {
  const encrypted = isEncrypted(data)

  if (encrypted) {
    if (!password) {
      throw new PasswordRequiredError(fileName)
    }
    const decrypted = await decryptOfficeFile(data, password)
    if (!decrypted) {
      throw new Error(`"${fileName}" 密码错误或加密格式不受支持`)
    }
    return XLSX.read(new Uint8Array(decrypted), { type: 'array' })
  }

  // Not encrypted — parse directly
  try {
    return XLSX.read(data, { type: 'array' })
  } catch (err) {
    throw new Error(`读取 "${fileName}" 失败: ${err.message}`)
  }
}

export function getSheetNames(file, password) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = async (e) => {
      try {
        const data = new Uint8Array(e.target.result)
        const workbook = await readWorkbook(data, password, file.name)
        resolve(workbook.SheetNames)
      } catch (err) {
        reject(err)
      }
    }
    reader.onerror = () => reject(new Error(`读取 "${file.name}" 失败`))
    reader.readAsArrayBuffer(file)
  })
}

export function parseExcelFile(file, sheetName, password) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = async (e) => {
      try {
        const data = new Uint8Array(e.target.result)
        const workbook = await readWorkbook(data, password, file.name)
        const name = sheetName || workbook.SheetNames[0]
        const sheet = workbook.Sheets[name]
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' })
        const headers = rows.length > 0 ? Object.keys(rows[0]) : []
        resolve({ rows, headers, fileName: file.name, sheetNames: workbook.SheetNames, activeSheet: name })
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
  const values = rows.map(r => r[header])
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
