const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const C = require("../core.js");
const catalog = JSON.parse(
  fs.readFileSync(require.resolve("../data/foods.json"), "utf8"),
);

test("保留食品标签的膳食纤维标记，未知值可保留为空", () => {
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-nuts').fiber,8.2);
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-meatballs').fiberEstimated,false);
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261112-pitted-grey-dates').fiberEstimated,false);
  assert.ok(catalog.foods.every(f=>f.fiber===null || (typeof f.fiber==='number' && f.fiber>=0)));
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-whey').fiber,0);
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-whey').fiberEstimated,true);
});

test("香蕉按65%果肉折算为带皮称重，旧快照仍按原口径核算费用，鸡胸肉价格对应正确", () => {
  const update=catalog.foodUpdates.find(u=>u.id==='reference-usda-09040');
  const banana=catalog.foods.find(f=>f.id===update.id);
  const old={...banana,...update.from}; delete old.purchase;
  const state=C.initialState(); state.foods=[old];
  const migrated=C.installBuiltinFoods(state,catalog).state.foods.find(f=>f.id===old.id);
  assert.ok(migrated.name.includes('带皮'));
  assert.ok(Math.abs(migrated.kcal-89*.65)<1e-9);
  assert.ok(Math.abs(C.costs([{food:migrated,grams:1000}]).known-6)<1e-9);
  assert.ok(Math.abs(C.costs([{food:old,grams:650}],[migrated]).known-6)<1e-9);
  assert.equal(old.kcal,89);
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-chicken-pinduoduo').purchase.amount,88.8);
  assert.equal(catalog.foods.find(f=>f.id==='photo-20261111-cp-shuanrou').purchase,undefined);
});

test("旧食物库补入采购价，个人价格与主动清空保留，葱姜按名称补价", () => {
  const state=C.installBuiltinFoods(C.initialState(),catalog).state;
  const priced=state.foods.find(f=>f.purchase);
  const id=priced.id;
  delete priced.purchase;
  const installed=C.installBuiltinFoods(state,catalog);
  assert.ok(installed.state.foods.find(f=>f.id===id).purchase);
  assert.equal(installed.changed,true);
  priced.price=999;
  assert.equal(C.installBuiltinFoods(state,catalog).state.foods.find(f=>f.id===id).purchase,undefined);
  priced.price=null; priced.purchase=null;
  assert.equal(C.installBuiltinFoods(state,catalog).state.foods.find(f=>f.id===id).purchase,null);
  const personal={...state.foods[0],id:"personal-spring-onion",name:"葱",price:null};
  delete personal.purchase; state.foods.push(personal);
  assert.equal(C.installBuiltinFoods(state,catalog).state.foods.find(f=>f.id===personal.id).purchase.amount,2);
});

test("用户确认的两个坚果迁移为一条，历史营养快照保持原样", () => {
  const state = C.installBuiltinFoods(C.initialState(), catalog).state;
  const nut = state.foods.find(f => f.id === "photo-20261111-nuts");
  nut.name = "高蛋白纯纯坚果（截图款）";
  state.foods.push({ ...nut, id: "photo-20261112-pure-nut-kernels", name: "纯坚果仁（罐装）" });
  const result = C.installBuiltinFoods(state, catalog);
  assert.equal(result.changed, true);
  assert.equal(result.state.foods.filter(f => /坚果/.test(f.name)).length, 1);
  assert.equal(result.state.foods.find(f => f.id === nut.id).name, "纯坚果仁（罐装）");
  assert.equal(state.foods.length, catalog.foods.length + 1);
  assert.equal(C.installBuiltinFoods(result.state, catalog).changed, false);
});
test("精简后的自带目录与离线脚本一致，外卖编号只保留在停用清单中", () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(require.resolve("../data/foods.js"), "utf8"),
    ctx,
  );
  assert.equal(
    JSON.stringify(ctx.QingpanBuiltinFoods),
    JSON.stringify(catalog),
  );
  catalog.foods.forEach(C.validateFood);
  assert.ok(catalog.retiredFoodIds.length > 0);
  const retired = new Set(catalog.retiredFoodIds);
  assert.equal(retired.size, catalog.retiredFoodIds.length);
  assert.ok(catalog.foods.every(f => !f.category.startsWith("外卖") && !retired.has(f.id)));
  assert.ok(catalog.foods.filter(f => f.category === "今日外卖").every(f => f.catalogScope === "current-takeout" && C.counted(f)));
  assert.equal(catalog.foods.find(f => f.id === "haitian-scallion-oil-noodle-sauce-chicken-mushroom-200g").category, "调味品");
});
test("手机同步新外卖估算时移除上一批，已选记录保留原热量", () => {
  const current = {...catalog.foods[0], id:"takeout-current", name:"同名套餐", category:"今日外卖", catalogScope:"current-takeout", kcal:120};
  const replacement = {...current, id:"takeout-next", kcal:160};
  const state = C.installBuiltinFoods(C.initialState(), {...catalog, foods:[current]}).state;
  const row = {id:"selected", food:C.clone(current), meal:"全天", grams:100, min:0, max:500, step:1, fixed:true};
  state.days["2026-12-21"] = {meals:state.meals, target:state.profiles[0], plan:[row], actual:[]};
  const next = C.installBuiltinFoods(state, {...catalog, foods:[replacement], retiredFoodIds:[...catalog.retiredFoodIds,current.id]}).state;
  assert.deepEqual(next.foods.map(f => f.id), [replacement.id]);
  assert.equal(C.totals(next.days["2026-12-21"].plan).kcal, 120);
});
test("公共目录停用旧外卖时，保留计划、实际、套餐快照和个人食物", () => {
  const state = C.initialState();
  const sauce = catalog.foods.find(f => f.id === "haitian-scallion-oil-noodle-sauce-chicken-mushroom-200g");
  const takeout = {...catalog.foods[0], id:catalog.retiredFoodIds[0], name:"历史外卖测试", category:"外卖"};
  const personal = {...takeout, id:"personal-takeout-fixture", name:"个人外卖测试"};
  state.foods = [takeout, personal, {...sauce, category:"调味酱", price:17}];
  const row = {id:"history", food:C.clone(takeout), meal:"全天", grams:100, min:0, max:500, step:1, fixed:true};
  state.days["2026-12-21"] = {meals:state.meals, target:state.profiles[0], plan:[row], actual:[row]};
  state.templates = [{id:"template", name:"历史模板", target:state.profiles[0], meals:state.meals, rows:[row]}];
  const result = C.installBuiltinFoods(state, catalog);
  C.validateState(result.state);
  assert.ok(!result.state.foods.some(f => f.id === takeout.id));
  assert.deepEqual(result.state.days, state.days);
  assert.deepEqual(result.state.templates, state.templates);
  assert.ok(result.state.foods.some(f => f.id === personal.id));
  const updated = result.state.foods.find(f => f.id === sauce.id);
  assert.equal(updated.category, "调味品");
  assert.equal(updated.price, 17);
  assert.ok(state.foods.some(f => f.id === takeout.id));
  assert.equal(C.installBuiltinFoods(result.state, catalog).changed, false);
  state.foods[2].category = "我的调料";
  assert.equal(C.installBuiltinFoods(state, catalog).state.foods.find(f => f.id === sauce.id).category, "我的调料");
});
test("同名外卖各自保留整单热量，可选称重和未知宏量营养", () => {
  const base = {name:"同名外卖", meal:"全天"};
  const first = C.takeoutRow({...base,id:"first",kcal:620});
  const second = C.takeoutRow({...base,id:"second",kcal:710,grams:350,protein:25});
  assert.equal(C.totals([first]).kcal, 620);
  assert.equal(C.totals([second]).kcal, 710);
  assert.ok(Math.abs(C.totals([second]).protein-25) < 1e-9);
  assert.equal(first.food.protein, null);
  assert.equal(first.food.unweighedTakeout, true);
  assert.equal(second.food.unweighedTakeout, false);
  assert.throws(() => C.takeoutRow({...base,id:"bad",kcal:NaN}));
});
test("首次安装保留现有食物与记录；相同食物只添加一次", () => {
  const state = C.initialState();
  const existing = C.clone(catalog.foods[0]);
  existing.kcal = 400;
  state.foods = [existing];
  const installed = C.installBuiltinFoods(state, catalog);
  assert.equal(installed.state.foods.length, catalog.foods.length);
  assert.equal(installed.state.foods[0].kcal, 400);
  assert.equal(state.foods.length, 1);
  const again = C.installBuiltinFoods(installed.state, catalog);
  assert.equal(again.added, 0);
  assert.equal(again.changed, false);
  assert.deepEqual(installed.state.profiles, state.profiles);
  assert.deepEqual(installed.state.days, state.days);
});
test("删掉自带食物后刷新不复活；新版本只补充从未见过的编号", () => {
  const state = C.installBuiltinFoods(C.initialState(), catalog).state;
  const removed = state.foods.shift();
  state.foods[0].name = "个人修改的名称";
  const again = C.installBuiltinFoods(state, catalog);
  assert.equal(again.state.foods.length, catalog.foods.length - 1);
  assert.equal(again.state.foods[0].name, "个人修改的名称");
  assert.ok(!again.state.foods.some((f) => f.id === removed.id));
  const newCatalog = C.clone(catalog);
  newCatalog.foods.push({
    ...catalog.foods[0],
    id: "catalog-next-version-fixture",
    name: "仅测试的新食物",
  });
  const upgraded = C.installBuiltinFoods(again.state, newCatalog);
  assert.equal(upgraded.added, 1);
  assert.equal(upgraded.state.foods.length, catalog.foods.length);
  assert.ok(!upgraded.state.foods.some((f) => f.id === removed.id));
  assert.equal(upgraded.state.foods[0].name, "个人修改的名称");
});
test("备份包含初始化记录并兼容旧格式；无效元数据被拒绝", () => {
  const state = C.installBuiltinFoods(C.initialState(), catalog).state;
  assert.equal(
    C.validateState(JSON.parse(JSON.stringify(state))).builtinFoodsSeen.length,
    catalog.foods.length,
  );
  const legacy = C.initialState();
  delete legacy.builtinFoodsSeen;
  assert.ok(C.validateState(legacy));
  for (const bad of ["bad", [null], ["a", "a"]]) {
    const corrupt = C.clone(state);
    corrupt.builtinFoodsSeen = bad;
    assert.throws(() => C.validateState(corrupt));
  }
});
