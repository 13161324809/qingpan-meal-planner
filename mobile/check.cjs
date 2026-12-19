const fs = require('node:fs')
const path = require('node:path')
const core = require('../core.js')
const file = process.argv[2] || path.join(__dirname, 'empty-state.json')
try {
  const state = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  core.validateState(state)
  const roundTrip = JSON.parse(JSON.stringify(state))
  core.validateState(roundTrip)
  const days = Object.values(state.days)
  for (const day of days) {
    for (const rows of [day.plan, day.actual]) core.costs(rows, [])
  }
  console.log(JSON.stringify({version:state.version,foods:state.foods.length,days:days.length,templates:state.templates.length,valid:true}))
} catch {
  console.error('校验失败。请在本机检查文件、版本与 core.validateState 约束。未改动原件。')
  process.exitCode = 1
}
