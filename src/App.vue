<template>
  <div id="app-root">
    <!-- Header -->
    <div class="header">
      <h1>📊 Excel Sync & Compare Master</h1>
      <div class="header-actions">
        <t-button
          theme="primary"
          variant="outline"
          @click="mappingDialogVisible = true"
        >
          <template #icon><t-icon name="link" /></template>
          字段映射
        </t-button>
        <t-button theme="default" @click="exportConfig">
          <template #icon><t-icon name="download" /></template>
          导出配置
        </t-button>
        <t-button theme="default" @click="triggerImportConfig">
          <template #icon><t-icon name="upload" /></template>
          导入配置
        </t-button>
        <input
          ref="configInput"
          type="file"
          accept=".json"
          style="display: none"
          @change="importConfig"
        />
      </div>
    </div>

    <t-divider />

    <!-- Settings Zone -->
    <div class="settings-zone">
      <t-row :gutter="16">
        <!-- Table A Card -->
        <t-col :span="6">
          <t-card title="📋 Table A" bordered>
            <t-upload
              theme="file"
              :auto-upload="false"
              accept=".xlsx,.xls,.csv,.ods,.xlsb,.xlsm,.xml,.et,.txt,.dbf,.prn,.slk,.dif"
              @change="(files) => handleUpload(files, 'A')"
            />
            <t-alert
              v-if="tableA.rows.length"
              theme="success"
              style="margin-top: 8px"
            >
              已加载 {{ tableA.rows.length }} 行 ·
              {{ tableA.headers.length }} 列
              <template v-if="tableA.sheetNames.length > 1">
                · 工作表: {{ tableA.activeSheet }}</template
              >
            </t-alert>
            <t-select
              v-if="tableA.sheetNames.length > 1"
              v-model="tableA.activeSheet"
              placeholder="选择工作表"
              style="margin-top: 8px; width: 100%"
              @change="(val) => handleSheetChange(val, 'A')"
            >
              <t-option
                v-for="s in tableA.sheetNames"
                :key="s"
                :value="s"
                :label="s"
              />
            </t-select>
            <t-select
              v-if="tableA.headers.length"
              v-model="tableA.keyColumn"
              placeholder="选择唯一索引列"
              clearable
              filterable
              style="margin-top: 8px; width: 100%"
              @change="onKeyChange"
            >
              <t-option
                v-for="h in tableA.headers"
                :key="h"
                :value="h"
                :label="h"
              />
            </t-select>
          </t-card>
        </t-col>

        <!-- Table B Card -->
        <t-col :span="6">
          <t-card title="📋 Table B" bordered>
            <t-upload
              theme="file"
              :auto-upload="false"
              accept=".xlsx,.xls,.csv,.ods,.xlsb,.xlsm,.xml,.et,.txt,.dbf,.prn,.slk,.dif"
              @change="(files) => handleUpload(files, 'B')"
            />
            <t-alert
              v-if="tableB.rows.length"
              theme="success"
              style="margin-top: 8px"
            >
              已加载 {{ tableB.rows.length }} 行 ·
              {{ tableB.headers.length }} 列
              <template v-if="tableB.sheetNames.length > 1">
                · 工作表: {{ tableB.activeSheet }}</template
              >
            </t-alert>
            <t-select
              v-if="tableB.sheetNames.length > 1"
              v-model="tableB.activeSheet"
              placeholder="选择工作表"
              style="margin-top: 8px; width: 100%"
              @change="(val) => handleSheetChange(val, 'B')"
            >
              <t-option
                v-for="s in tableB.sheetNames"
                :key="s"
                :value="s"
                :label="s"
              />
            </t-select>
            <t-select
              v-if="tableB.headers.length"
              v-model="tableB.keyColumn"
              placeholder="选择唯一索引列"
              clearable
              filterable
              style="margin-top: 8px; width: 100%"
              @change="onKeyChange"
            >
              <t-option
                v-for="h in tableB.headers"
                :key="h"
                :value="h"
                :label="h"
              />
            </t-select>
          </t-card>
        </t-col>
      </t-row>
    </div>

    <!-- Duplicate Key Warning -->
    <t-dialog
      v-model:visible="duplicateDialog.visible"
      header="⚠️ 重复键警告"
      :confirm-btn="null"
      cancel-btn="我知道了"
      width="600px"
    >
      <div
        v-for="d in duplicateDialog.items"
        :key="d.key"
        style="margin-bottom: 4px"
      >
        Table {{ d.table }} — 列 "{{ d.column }}" 中的键 "{{ d.key }}" 重复出现
        (行 {{ d.rowA + 2 }} 和行 {{ d.rowB + 2 }})
      </div>
    </t-dialog>

    <!-- Field Mapping Dialog -->
    <t-dialog
      v-model:visible="mappingDialogVisible"
      header="🔗 字段映射配置"
      width="800px"
      :footer="false"
    >
      <div style="margin-bottom: 12px; display: flex; gap: 8px">
        <t-button size="small" theme="primary" @click="addSimpleMapping">
          <template #icon><t-icon name="add" /></template>
          简单映射
        </t-button>
        <t-button
          size="small"
          theme="warning"
          variant="outline"
          @click="addFormulaMapping"
        >
          <template #icon><t-icon name="functions" /></template>
          公式映射
        </t-button>
        <t-tag
          v-if="mappings.length > 0"
          theme="primary"
          variant="light"
          style="margin-left: auto"
        >
          {{ mappings.length }} 条规则
        </t-tag>
      </div>

      <div
        v-if="mappings.length === 0"
        style="color: #999; text-align: center; padding: 32px"
      >
        暂无映射规则，请点击上方按钮添加
      </div>

      <div v-for="(m, idx) in mappings" :key="idx" class="mapping-row">
        <t-tag
          :theme="m.type === 'simple' ? 'primary' : 'warning'"
          size="small"
          style="min-width: 56px; text-align: center; flex-shrink: 0"
        >
          {{ m.type === 'simple' ? '简单' : '公式' }}
        </t-tag>

        <template v-if="m.type === 'simple'">
          <t-select
            v-model="m.sourceCol"
            placeholder="Table A 列"
            filterable
            size="small"
            style="flex: 1; min-width: 0"
          >
            <t-option
              v-for="h in tableA.headers"
              :key="h"
              :value="h"
              :label="h"
            />
          </t-select>
          <t-icon name="arrow-right" style="flex-shrink: 0" />
          <t-select
            v-model="m.targetCol"
            placeholder="Table B 列"
            filterable
            size="small"
            style="flex: 1; min-width: 0"
          >
            <t-option
              v-for="h in tableB.headers"
              :key="h"
              :value="h"
              :label="h"
            />
          </t-select>
        </template>

        <template v-if="m.type === 'formula'">
          <t-input
            v-model="m.formula"
            placeholder="如: {基本工资} + {绩效} - {扣款}"
            size="small"
            style="flex: 3; min-width: 0"
          />
          <t-icon name="equals" style="flex-shrink: 0" />
          <t-select
            v-model="m.targetCol"
            placeholder="目标列"
            filterable
            size="small"
            style="flex: 1; min-width: 0"
          >
            <t-option
              v-for="h in tableB.headers"
              :key="h"
              :value="h"
              :label="h"
            />
          </t-select>
        </template>

        <t-button
          theme="danger"
          variant="text"
          size="small"
          @click="removeMapping(idx)"
          style="flex-shrink: 0"
        >
          <t-icon name="delete" />
        </t-button>
      </div>
    </t-dialog>

    <t-divider />

    <!-- Workbench -->
    <div class="workbench" v-if="tableA.rows.length || tableB.rows.length">
      <t-row :gutter="16">
        <t-col :span="6">
          <t-card title="Table A" bordered>
            <template #actions>
              <t-button
                size="small"
                variant="outline"
                @click="exportTable('A')"
              >
                <template #icon><t-icon name="download" /></template>
                导出
              </t-button>
            </template>
            <div ref="tableAWrapper" class="table-wrapper">
              <t-table
                :key="'A-' + comparisonKey"
                :data="tableA.rows"
                :columns="tableAColumns"
                row-key="__row_id__"
                bordered
                :max-height="500"
                size="small"
                :row-class-name="(ctx) => getRowClass(ctx, 'A')"
                @row-click="(ctx) => onRowClick(ctx, 'A')"
                hover
              >
              </t-table>
            </div>
          </t-card>
        </t-col>
        <t-col :span="6">
          <t-card title="Table B" bordered>
            <template #actions>
              <t-button
                size="small"
                variant="outline"
                @click="exportTable('B')"
              >
                <template #icon><t-icon name="download" /></template>
                导出
              </t-button>
            </template>
            <div ref="tableBWrapper" class="table-wrapper">
              <t-table
                :key="'B-' + comparisonKey"
                :data="tableB.rows"
                :columns="tableBColumns"
                row-key="__row_id__"
                bordered
                :max-height="500"
                size="small"
                :row-class-name="(ctx) => getRowClass(ctx, 'B')"
                @row-click="(ctx) => onRowClick(ctx, 'B')"
                hover
              >
              </t-table>
            </div>
          </t-card>
        </t-col>
      </t-row>

      <!-- Sync Actions -->
      <div class="sync-actions">
        <t-button theme="primary" @click="syncAToB">
          <template #icon><t-icon name="arrow-right" /></template>
          Sync A → B
        </t-button>
        <t-button theme="primary" @click="syncBToA">
          <template #icon><t-icon name="arrow-left" /></template>
          Sync B → A
        </t-button>
        <t-button theme="default" @click="runComparison">
          <template #icon><t-icon name="refresh" /></template>
          刷新对比
        </t-button>
      </div>

      <!-- Stats -->
      <div class="stats-bar" v-if="comparisonStats">
        <t-tag theme="success" variant="light"
          >匹配: {{ comparisonStats.matched }}</t-tag
        >
        <t-tag theme="warning" variant="light"
          >差异: {{ comparisonStats.diffs }}</t-tag
        >
        <t-tag theme="danger" variant="light"
          >错误: {{ comparisonStats.errors }}</t-tag
        >
        <t-tag theme="default" variant="light"
          >仅A: {{ comparisonStats.onlyA }}</t-tag
        >
        <t-tag theme="default" variant="light"
          >仅B: {{ comparisonStats.onlyB }}</t-tag
        >
      </div>
    </div>

    <t-divider />
    <div class="footer">
      Excel Sync & Compare Master v3.0 · 纯浏览器端运行，数据不上传服务器
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, nextTick, h } from 'vue'
import {
  parseExcelFile,
  getSheetNames,
  exportToExcel,
} from './core/excelParser.js'
import { calculateFormula } from './core/formulaEngine.js'
import { matchRows } from './core/dataMatcher.js'
import { applySync, computeComparison } from './core/syncEngine.js'
import { MessagePlugin } from 'tdesign-vue-next'

// ── State ──────────────────────────────────────────
const configInput = ref(null)
const mappingDialogVisible = ref(false)
const comparisonKey = ref(0)

const tableA = reactive({
  rows: [],
  headers: [],
  keyColumn: '',
  fileName: '',
  sheetNames: [],
  activeSheet: '',
  rawFile: null,
})
const tableB = reactive({
  rows: [],
  headers: [],
  keyColumn: '',
  fileName: '',
  sheetNames: [],
  activeSheet: '',
  rawFile: null,
})
const mappings = ref([])
const comparisonResults = ref([])
const selectedKey = ref({ A: null, B: null })
const comparisonStats = ref(null)

const duplicateDialog = reactive({ visible: false, items: [] })

// Assign row IDs for table keying
function assignRowIds(rows) {
  rows.forEach((r, i) => {
    r.__row_id__ = i
  })
}

// ── File Upload ────────────────────────────────────
async function handleUpload(files, table) {
  const fileObj = files && files.length ? files[files.length - 1] : null
  if (!fileObj) return
  const file = fileObj.raw || fileObj
  if (!file) return
  const target = table === 'A' ? tableA : tableB

  try {
    const sheetNames = await getSheetNames(file)
    const result = await parseExcelFile(file, sheetNames[0])

    assignRowIds(result.rows)
    target.rows = result.rows
    target.headers = result.headers
    target.fileName = result.fileName
    target.sheetNames = result.sheetNames
    target.activeSheet = result.activeSheet
    target.rawFile = file
    target.keyColumn = ''
    const sheetInfo =
      sheetNames.length > 1 ? ` (工作表: ${result.activeSheet})` : ''
    MessagePlugin.success(
      `${result.fileName} 加载成功 (${result.rows.length} 行)${sheetInfo}`,
    )
    comparisonResults.value = []
    comparisonStats.value = null
  } catch (err) {
    MessagePlugin.error(err.message)
  }
}

async function handleSheetChange(sheetName, table) {
  const target = table === 'A' ? tableA : tableB
  if (!target.rawFile) return
  try {
    const result = await parseExcelFile(target.rawFile, sheetName)

    assignRowIds(result.rows)
    target.rows = result.rows
    target.headers = result.headers
    target.activeSheet = result.activeSheet
    target.keyColumn = ''
    comparisonResults.value = []
    comparisonStats.value = null
    MessagePlugin.success(
      `已切换到工作表 "${sheetName}" (${result.rows.length} 行)`,
    )
  } catch (err) {
    MessagePlugin.error(err.message)
  }
}

// ── Key Change ─────────────────────────────────────
function onKeyChange() {
  comparisonResults.value = []
  comparisonStats.value = null
}

// ── Table Columns ──────────────────────────────────
const tableAColumns = computed(() =>
  tableA.headers.map((colName) => ({
    colKey: colName,
    title: colName,
    ellipsis: true,
    minWidth: 120,
    cell: (_h, { row }) =>
      _h(
        'span',
        { style: getCellStyle(colName, row, 'A') },
        String(row[colName] ?? ''),
      ),
  })),
)
const tableBColumns = computed(() =>
  tableB.headers.map((colName) => ({
    colKey: colName,
    title: colName,
    ellipsis: true,
    minWidth: 120,
    cell: (_h, { row }) =>
      _h(
        'span',
        { style: getCellStyle(colName, row, 'B') },
        String(row[colName] ?? ''),
      ),
  })),
)

// ── Mappings ───────────────────────────────────────
function addSimpleMapping() {
  mappings.value.push({
    type: 'simple',
    sourceCol: tableA.headers[0] || '',
    targetCol: tableB.headers[0] || '',
  })
}
function addFormulaMapping() {
  mappings.value.push({
    type: 'formula',
    formula: '',
    targetCol: tableB.headers[0] || '',
  })
}
function removeMapping(idx) {
  mappings.value.splice(idx, 1)
}

// ── Comparison ─────────────────────────────────────
function runComparison() {
  if (!tableA.keyColumn || !tableB.keyColumn) {
    MessagePlugin.warning('请先为两个表选择唯一索引列')
    return
  }
  if (mappings.value.length === 0) {
    MessagePlugin.warning('请至少添加一条映射规则')
    return
  }

  const matchResult = matchRows(
    tableA,
    tableA.keyColumn,
    tableB,
    tableB.keyColumn,
  )

  // Check duplicates
  if (matchResult.duplicates.length > 0) {
    duplicateDialog.items = matchResult.duplicates
    duplicateDialog.visible = true
    return
  }

  comparisonResults.value = computeComparison(
    tableA.rows,
    tableB.rows,
    tableA.keyColumn,
    tableB.keyColumn,
    mappings.value,
  )

  const stats = {
    matched: 0,
    diffs: 0,
    errors: 0,
    onlyA: matchResult.onlyInA.length,
    onlyB: matchResult.onlyInB.length,
  }
  for (const r of comparisonResults.value) {
    if (r.status === 'same') stats.matched++
    else if (r.status === 'diff') stats.diffs++
    else if (r.status === 'error') stats.errors++
  }
  comparisonStats.value = stats
  comparisonKey.value++
}

const tableAWrapper = ref(null)
const tableBWrapper = ref(null)

// ── Row Click / Highlight ──────────────────────────
async function onRowClick(ctx, table) {
  const row = ctx.row
  const keyCol = table === 'A' ? tableA.keyColumn : tableB.keyColumn
  const otherKeyCol = table === 'A' ? tableB.keyColumn : tableA.keyColumn
  if (!keyCol || !otherKeyCol) return
  const key = String(row[keyCol] ?? '')
  selectedKey.value[table] = key
  selectedKey.value[table === 'A' ? 'B' : 'A'] = key

  // Scroll the other table to the corresponding row
  await nextTick()
  const other = table === 'A' ? 'B' : 'A'
  const wrapper = other === 'A' ? tableAWrapper.value : tableBWrapper.value
  if (!wrapper) return
  const highlightRow = wrapper.querySelector('.row-highlight')
  if (highlightRow) {
    highlightRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }
}

function getRowClass(ctx, table) {
  const otherKey = selectedKey.value[table === 'A' ? 'B' : 'A']
  const keyCol = table === 'A' ? tableA.keyColumn : tableB.keyColumn
  if (otherKey && String(ctx.row[keyCol] ?? '') === otherKey) {
    return 'row-highlight'
  }
  return ''
}

function getCellStyle(colKey, row, table) {
  if (comparisonResults.value.length === 0) return {}
  const keyCol = table === 'A' ? tableA.keyColumn : tableB.keyColumn
  const rowKey = String(row[keyCol] ?? '')
  const cr = comparisonResults.value.find((r) => r.key === rowKey)
  if (!cr) return {}

  const diff = cr.diffs.find(
    (d) =>
      (table === 'A' && d.sourceCol === colKey) ||
      (table === 'B' && d.targetCol === colKey),
  )
  if (!diff) return {}

  if (diff.status === 'error')
    return {
      backgroundColor: '#ffe0e0',
      color: '#d54941',
      padding: '2px 6px',
      borderRadius: '4px',
      boxShadow: 'inset 0 0 0 2px #e34d59',
    }
  if (diff.status === 'mismatch')
    return {
      backgroundColor: '#fff0f0',
      padding: '2px 6px',
      borderRadius: '4px',
      boxShadow: 'inset 0 0 0 2px #f5a0a0',
    }
  if (diff.status === 'match')
    return {
      backgroundColor: '#e8f5e9',
      padding: '2px 6px',
      borderRadius: '4px',
      boxShadow: 'inset 0 0 0 2px #66bb6a',
    }
  return {}
}

// ── Sync ───────────────────────────────────────────
function syncAToB() {
  if (!canSync()) return
  applySync(
    tableA.rows,
    tableB.rows,
    tableA.keyColumn,
    tableB.keyColumn,
    mappings.value,
    'A->B',
  )
  MessagePlugin.success('A → B 同步完成')
  runComparison()
}

function syncBToA() {
  if (!canSync()) return
  applySync(
    tableB.rows,
    tableA.rows,
    tableB.keyColumn,
    tableA.keyColumn,
    mappings.value,
    'B->A',
  )
  MessagePlugin.success('B → A 同步完成')
  runComparison()
}

function canSync() {
  if (!tableA.keyColumn || !tableB.keyColumn) {
    MessagePlugin.warning('请先为两个表选择唯一索引列')
    return false
  }
  if (mappings.value.length === 0) {
    MessagePlugin.warning('请至少添加一条映射规则')
    return false
  }
  return true
}

// ── Export ─────────────────────────────────────────
function exportTable(table) {
  const target = table === 'A' ? tableA : tableB
  if (target.rows.length === 0) {
    MessagePlugin.warning('没有数据可导出')
    return
  }
  // Remove internal __row_id__ before export
  const cleanRows = target.rows.map(({ __row_id__, ...rest }) => rest)
  const name = target.fileName
    ? target.fileName.replace('.xlsx', '_export.xlsx')
    : `Table_${table}_export.xlsx`
  exportToExcel(cleanRows, name)
  MessagePlugin.success(`已导出 ${name}`)
}

// ── Config Persistence ─────────────────────────────
function exportConfig() {
  const config = {
    tableA: {
      keyColumn: tableA.keyColumn,
      fileName: tableA.fileName,
      activeSheet: tableA.activeSheet,
    },
    tableB: {
      keyColumn: tableB.keyColumn,
      fileName: tableB.fileName,
      activeSheet: tableB.activeSheet,
    },
    mappings: mappings.value,
  }
  const blob = new Blob([JSON.stringify(config, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'excel-sync-config.json'
  a.click()
  URL.revokeObjectURL(url)
  MessagePlugin.success('配置已导出')
}

function triggerImportConfig() {
  configInput.value?.click()
}

function importConfig(e) {
  const file = e.target.files[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = (ev) => {
    try {
      const config = JSON.parse(ev.target.result)
      if (config.tableA) {
        tableA.keyColumn = config.tableA.keyColumn || ''
        tableA.activeSheet = config.tableA.activeSheet || ''
      }
      if (config.tableB) {
        tableB.keyColumn = config.tableB.keyColumn || ''
        tableB.activeSheet = config.tableB.activeSheet || ''
      }
      if (config.mappings) {
        mappings.value = config.mappings
      }
      MessagePlugin.success('配置已导入')
    } catch (err) {
      MessagePlugin.error('配置文件解析失败')
    }
  }
  reader.readAsText(file)
  e.target.value = ''
}
</script>

<style>
/* ── Global ──────────────────────────────────────── */
body {
  margin: 0;
  background: #f5f7fa;
  font-family:
    -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

#app-root {
  max-width: 100%;
  margin: 0 auto;
  padding: 8px 16px;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.header h1 {
  margin: 0;
  font-size: 22px;
  color: #1f2937;
}
.header-actions {
  display: flex;
  gap: 8px;
}

.settings-zone {
  margin: 16px 0;
}

.mapping-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid #f0f0f0;
}

.workbench {
  margin: 16px 0;
}

.table-wrapper {
  overflow: auto;
}

.sync-actions {
  display: flex;
  justify-content: center;
  gap: 12px;
  margin: 20px 0;
}

.stats-bar {
  display: flex;
  justify-content: center;
  gap: 12px;
  margin: 8px 0;
}

.footer {
  text-align: center;
  color: #999;
  font-size: 12px;
  padding: 12px 0;
}

/* ── Row Highlight ───────────────────────────────── */
.row-highlight td {
  background-color: #e3f0ff !important;
  transition: background-color 0.2s;
}

/* ── TDesign Table Tweaks ────────────────────────── */
.t-table {
  font-size: 13px;
}
</style>
