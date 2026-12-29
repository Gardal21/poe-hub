-- Drives Path of Building's own calculation engine for the hub.
-- Reads one JSON request per line on stdin, writes one JSON answer per line on stdout.
-- Every number comes from PoB; this file only chooses what to test and compares results.
local runtime = ...
local windows = jit.os == "Windows"
if windows then
	package.path = runtime .. "\\lua\\?.lua;" .. runtime .. "\\lua\\?\\init.lua;" .. package.path
	package.cpath = runtime .. "\\?.dll;" .. package.cpath
else
	package.path = runtime .. "/lua/?.lua;" .. runtime .. "/lua/?/init.lua;" .. package.path
	-- PoB ships this module for Windows only; the calculations use it just to put separators in numbers, which are plain ASCII
	package.preload["lua-utf8"] = function() return string end
end
arg = {}

-- stdout carries answers only: PoB's own messages go to stderr
print = function(...)
	local t = { ... }
	for i = 1, select("#", ...) do t[i] = tostring(t[i]) end
	io.stderr:write(table.concat(t, " "), "\n")
end

local t_insert, sort, m_min, m_max, m_floor = table.insert, table.sort, math.min, math.max, math.floor

-- The same question must get the same answer every time. Lua walks a table in an order that changes at every start and
-- leaves ties in any order: these two do not.
local function t_sort(list, before)
	local at = {}
	for i, v in ipairs(list) do at[v] = i end
	sort(list, function(a, b)
		if before(a, b) then return true elseif before(b, a) then return false end
		return at[a] < at[b]
	end)
end
local keysOf = setmetatable({}, { __mode = "k" }) -- of the tables that never change
local function ordered(t, still)
	local keys = keysOf[t]
	if not keys then
		keys = {}
		for k in pairs(t) do t_insert(keys, k) end
		sort(keys, function(a, b) return tostring(a) < tostring(b) end)
		if still then keysOf[t] = keys end
	end
	local i = 0
	return function() i = i + 1; if keys[i] ~= nil then return keys[i], t[keys[i]] end end
end
local ffi = require("ffi")
ffi.cdef [[
typedef struct { const uint8_t *next_in; uint32_t avail_in; unsigned long total_in; uint8_t *next_out; uint32_t avail_out; unsigned long total_out;
	const char *msg; void *state; void *zalloc; void *zfree; void *opaque; int data_type; unsigned long adler; unsigned long reserved; } hub_z_stream;
int inflateInit2_(hub_z_stream *s, int bits, const char *version, int size);
int inflate(hub_z_stream *s, int flush);
int inflateEnd(hub_z_stream *s);
const char *zlibVersion(void);
]]
local zlib = ffi.load(windows and runtime .. "\\zlib1.dll" or "libz.so.1")
local function inflate(data)
	local s = ffi.new("hub_z_stream")
	if zlib.inflateInit2_(s, 47, zlib.zlibVersion(), ffi.sizeof(s)) ~= 0 then return nil end
	local out, size = {}, 1048576
	local buf = ffi.new("uint8_t[?]", size)
	s.next_in, s.avail_in = ffi.cast("const uint8_t *", data), #data
	local rc
	repeat
		s.next_out, s.avail_out = buf, size
		rc = zlib.inflate(s, 0)
		if rc ~= 0 and rc ~= 1 then break end
		out[#out + 1] = ffi.string(buf, size - s.avail_out)
	until rc == 1 or (s.avail_in == 0 and s.avail_out ~= 0)
	zlib.inflateEnd(s)
	return rc == 1 and table.concat(out) or nil
end

-- PoB stops and waits for a key when it fails to start: fail at once instead
io.read = function() error("PoB asked for input") end

-- every file and folder that matches a pattern with * in it
local listFiles
if windows then
	ffi.cdef [[
typedef struct { uint32_t attributes; uint32_t created[2]; uint32_t accessed[2]; uint32_t written[2]; uint32_t sizeHigh; uint32_t sizeLow;
	uint32_t reserved[2]; char name[260]; char shortName[14]; } hub_find_data;
void *FindFirstFileA(const char *pattern, hub_find_data *data);
int FindNextFileA(void *handle, hub_find_data *data);
int FindClose(void *handle);
]]
	function listFiles(pattern)
		local out, d = {}, ffi.new("hub_find_data")
		local h = ffi.C.FindFirstFileA(pattern, d)
		if h == ffi.cast("void *", -1) then return out end
		repeat
			out[#out + 1] = { name = ffi.string(d.name), folder = math.floor(d.attributes / 16) % 2 == 1, time = d.written[1] * 4294967296 + d.written[0], size = d.sizeLow }
		until ffi.C.FindNextFileA(h, d) == 0
		ffi.C.FindClose(h)
		return out
	end
else
	-- statx and not stat: its layout is the same on every processor
	ffi.cdef [[
typedef struct { size_t count; char **paths; size_t offs; int flags; void *fn[5]; } hub_glob;
int glob(const char *pattern, int flags, void *onError, hub_glob *found);
void globfree(hub_glob *found);
typedef struct { int64_t sec; uint32_t nsec; int32_t pad; } hub_time;
typedef struct { uint32_t mask, blksize; uint64_t attributes; uint32_t nlink, uid, gid; uint16_t mode, pad; uint64_t ino, size, blocks, attributesMask;
	hub_time accessed, created, changed, written; uint8_t rest[128]; } hub_statx;
int statx(int folder, const char *path, int flags, unsigned int mask, hub_statx *out);
]]
	function listFiles(pattern)
		local out, g, s = {}, ffi.new("hub_glob"), ffi.new("hub_statx")
		if ffi.C.glob(pattern, 0, nil, g) == 0 then
			for i = 0, tonumber(g.count) - 1 do
				-- -100: relative to the working folder; 0x7ff: the basic fields
				if ffi.C.statx(-100, g.paths[i], 0, 0x7ff, s) == 0 then
					out[#out + 1] = { name = ffi.string(g.paths[i]):match("[^/]*$"), folder = math.floor(s.mode / 4096) == 4, time = tonumber(s.written.sec) + s.written.nsec / 1e9, size = tonumber(s.size) }
				end
			end
		end
		ffi.C.globfree(g)
		return out
	end
end
-- PoB looks its jewel tables up with this; without it they are silently left out of the results
local function fileSearch(pattern, wantFolders)
	local found = {}
	for _, f in ipairs(listFiles(pattern)) do
		if f.folder == (wantFolders or false) and f.name ~= "." and f.name ~= ".." then found[#found + 1] = f end
	end
	if #found == 0 then return nil end
	local i = 1
	return {
		GetFileName = function() return found[i].name end,
		GetFileModifiedTime = function() return found[i].time end,
		GetFileSize = function() return found[i].size end,
		NextFile = function() if i < #found then i = i + 1; return true end return false end,
	}
end

-- the wrapper defines stand-ins for the window functions; replace the ones the calculations rely on
local l_dofile = dofile
dofile = function(name)
	local r = l_dofile(name)
	if name == "_SimpleGraphic.def.lua" then
		Inflate, NewFileSearch = inflate, fileSearch
		GetScriptPath = function() return "." end
	end
	return r
end
l_dofile("HeadlessWrapper.lua")
dofile = l_dofile
local main = __mainObject__.main
if not main then error(__mainObject__.promptMsg or "PoB did not start") end
main.SaveSettings = function() end -- never touch the user's own PoB files

local json = require("dkjson")
collectgarbage("setpause", 300) -- thousands of calculations in a row: collect less often
local isPoe2 = data.itemMods.Item and not data.itemMods.Explicit
local huge = math.huge

---------------------------------------------------------------- reading results

local function num(v)
	if type(v) ~= "number" or v ~= v then return 0 end
	return v
end
local function dpsOf(o)
	if num(o.FullDPS) > 0 then return o.FullDPS end
	return num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0)
end
local ELEMENTS = { "Fire", "Cold", "Lightning", "Chaos" }
local CAPPED = { "Fire", "Cold", "Lightning" } -- the resistances every build wants at the maximum
local ATTRIBUTES = { "Str", "Dex", "Int" }

local NAMES = { Fire = "fuoco", Cold = "freddo", Lightning = "fulmine" }
local spiritAllowed = 0 -- PoB counts every Spirit gem as switched on: only what goes beyond today's figure is a loss
-- what a change breaks, compared with the build before it (two profiles)
local function problems(before, after)
	local list = {}
	for _, e in ipairs(CAPPED) do
		local now, was = after[e .. "Resist"], before[e .. "Resist"]
		-- below the usual 75%, or clearly below a maximum the build had raised: a point or two from a raised maximum is no trouble
		if (now < 75 and now < was) or after["Missing" .. e .. "Resist"] > before["Missing" .. e .. "Resist"] + 2 then
			t_insert(list, string.format("resistenza %s a %d%%", NAMES[e], after[e .. "Resist"]))
		end
	end
	for _, a in ipairs(ATTRIBUTES) do
		if after["Lack" .. a] > before["Lack" .. a] then t_insert(list, string.format("mancano %d %s", math.ceil(after["Lack" .. a]), a)) end
	end
	local short = after.LackSpirit - m_max(before.LackSpirit, spiritAllowed)
	if short > 0 then t_insert(list, string.format("mancano %d Spirit", math.ceil(short))) end
	if after.LackMana > before.LackMana then t_insert(list, "mana riservato oltre il massimo") end
	return list
end

local function pct(new, old)
	if old == 0 then return new > 0 and 100 or 0 end
	return (new / old - 1) * 100
end

-- what a player looks at when an item changes; the names are PoB's own
local KEYS = {}
for k in ([[TotalDPS IgniteDPS PoisonDPS BleedDPS TotalDot Speed CritChance CritMultiplier HitChance AreaOfEffectRadiusMetres ProjectileCount ManaCost ManaPerSecondCost LifePerSecondCost
	TotalEHP PhysicalMaximumHitTaken FireMaximumHitTaken ColdMaximumHitTaken LightningMaximumHitTaken ChaosMaximumHitTaken
	Life EnergyShield Ward Mana Armour Evasion PhysicalDamageReduction EvadeChance MeleeEvadeChance DeflectChance EffectiveBlockChance EffectiveSpellBlockChance EffectiveSpellSuppressionChance
	FireResist ColdResist LightningResist ChaosResist FireResistOverCap ColdResistOverCap LightningResistOverCap ChaosResistOverCap MissingFireResist MissingColdResist MissingLightningResist MissingChaosResist
	LifeRegenRecovery EnergyShieldRegenRecovery ManaRegenRecovery EnergyShieldRecharge LifeLeechGainRate ManaLeechGainRate EnergyShieldLeechGainRate
	Spirit SpiritUnreserved ManaUnreserved LifeUnreserved Str Dex Int EffectiveMovementSpeedMod StunThreshold AilmentThreshold
	StunAvoidChance FreezeAvoidChance IgniteAvoidChance ShockAvoidChance BleedAvoidChance PoisonAvoidChance LootRarityMagicEnemies CharmLimit LifeFlaskRecovery ActiveMinionLimit
	EnduranceChargesMax FrenzyChargesMax PowerChargesMax ReqStr ReqDex ReqInt]]):gmatch("%S+") do t_insert(KEYS, k) end

-- How the build is played, worked out when it is loaded, and an item without what such a build can get nothing from:
-- see "how the build works".
local plan, useful, PRICE, unfit
local still -- the modifiers that hold critical hits as they are, while a search is on
-- "Inevitable" critical hits step over them: every hit counts as critical, and with it the whole bonus
local function inevitable(o) return still and num(o.CritChance) >= 100 and plan.critNow and plan.critNow / m_max(num(o.CritMultiplier), 1) or 1 end
local function profile(o)
	local p = {}
	for _, k in ipairs(KEYS) do p[k] = m_max(m_min(num(o[k]), 1e15), -1e15) end
	p.DPS, p.immune, p.Area = dpsOf(o) * inevitable(o), o.ChaosInoculation and 1 or 0, o.AreaOfEffectMod and m_max(num(o.AreaOfEffectMod), 0.01) or 1
	for _, a in ipairs(ATTRIBUTES) do p["Lack" .. a] = m_max(num(o["Req" .. a]) - num(o[a]), 0) end
	p.LackSpirit, p.LackMana = m_max(-num(o.SpiritUnreserved), 0), m_max(-num(o.ManaUnreserved), 0)
	return p
end
local PROFILE = { "DPS", "LackStr", "LackDex", "LackInt", "LackSpirit", "LackMana" }
for _, k in ipairs(KEYS) do if not k:find("^Req") then t_insert(PROFILE, k) end end
local function diff(a, b)
	local list = {}
	for _, k in ipairs(PROFILE) do
		if math.abs(b[k] - a[k]) > 0.004 * m_max(1, m_min(math.abs(a[k]), 100)) then t_insert(list, { k = k, a = a[k], b = b[k] }) end
	end
	return list
end

-- One number for a whole build, in "percent" (100 * natural log). Survival is half effective hit pool and half
-- biggest hit taken, or a build that dodges a lot and dies to one hit would look safe.
-- Uncapped resistances, missing attributes and missing Spirit cost more than any modifier can give back.
-- A whole set has to reach 75% whatever the player prefers between damage and survival: there every missing point costs
-- more than any damage in its place. One item alone may leave a gap that the others fill: it costs less, and it is told.
local CAP = { set = 10, item = 1.5 }
local FULL = { res = CAP.item, chaos = 0.15, attr = 2, spirit = 1.5, mana = 0.5 }
local judge, worth = {}, nil -- a table, because Lua allows so many names in a file and in a function
do
	function judge.ln(v) return 100 * math.log(m_max(v, 1)) end
	-- Life counts for itself as well: bleeding and poison go past the energy shield, and flasks, stuns and ailments follow it.
	local LIFE = 0.2
	function judge.guard(p)
		return (1 - LIFE) * (0.5 * judge.ln(p.TotalEHP) + 0.25 * judge.ln(p.PhysicalMaximumHitTaken) + 0.25 * judge.ln(m_min(p.FireMaximumHitTaken, p.ColdMaximumHitTaken, p.LightningMaximumHitTaken)))
			+ LIFE * judge.ln(p.immune == 1 and p.EnergyShield or p.Life)
	end
	-- `judge.has`, while a whole set is looked for: the attributes the build has, or needs whatever it wears (tree, gems, kind of weapon, pieces that stay).
	-- Asking for more takes modifiers away from everything else, and more than one modifier can bring makes it an item for another class.
	local REACH, STRETCH, BEYOND = 30, 0.15, 2
	function judge.missing(p, a) return judge.has and m_max(p["Req" .. a] - judge.has[a], 0) or 0 end
	function judge.asks(p)
		local v = 0
		for _, a in ipairs(ATTRIBUTES) do local n = judge.missing(p, a); v = v + STRETCH * m_min(n, REACH) + BEYOND * m_max(n - REACH, 0) end
		return v
	end
	function judge.wearable(p) for _, a in ipairs(ATTRIBUTES) do if judge.missing(p, a) > REACH then return false end end return true end
	-- What an item makes worse than an empty slot is taken from the rest of the gear, which has to give it back before there is
	-- any gain: it counts twice. Even who plays for damage alone pays part of it, because a dead character deals none.
	local LEAST = 0.3
	function judge.toll(with, without, w)
		return m_max(1 - w, LEAST) * m_max(judge.guard(without) - judge.guard(with), 0) + m_max(w, LEAST) * m_max(judge.ln(without.DPS) - judge.ln(with.DPS), 0)
	end
	-- the same, told: what goes below an empty slot
	function judge.takes(with, without)
		local list = {}
		for _, k in ipairs({ "DPS", "Life", "EnergyShield", "Evasion", "Armour", "Mana", "FireResist", "ColdResist", "LightningResist", "ChaosResist" }) do
			if without[k] - with[k] > 0.01 * m_max(math.abs(without[k]), 100) then t_insert(list, { k = k, a = without[k], b = with[k] }) end
		end
		return #list > 0 and list or nil
	end
	judge.RES = 0.1 -- about what a point of resistance costs: the modifier that gives it back could have been something else
	judge.FLEX = 2 -- a rare can have what the rest is short of, a unique is what it is: it has to be clearly better
	-- PoE 2: attacks that empty the mana in a couple of seconds are damage only on paper. Eight seconds are enough for a flask to
	-- do the rest; every time the mana lasts half as long costs as much as losing about a fifth of the damage. What is paid with
	-- life has to last longer, because life is also what keeps the character standing: moving the cost there is no way out.
	local LASTS, LIFE_LASTS, THIRST = 8, 40, 18
	-- With everything on one side the other still decides between equals: boots of the kind the tree makes strong, not any boots.
	local TIE = 0.05
	function worth(p, w, cost)
		cost = cost or FULL
		local v = m_max(w, TIE) * judge.ln(p.DPS) + m_max(1 - w, TIE) * judge.guard(p) - judge.asks(p)
		v = v + 30 * p.EffectiveMovementSpeedMod
		-- where the damage is an area, how many enemies it takes at once counts as well: the figures are about one
		if plan and plan.area then v = v + 8 * math.log(p.Area) end
		-- below 75% counts as missing even when a lower maximum makes it "capped"; but some builds want a resistance
		-- negative and take that element in another way: it shows when it hurts far less than the other resistances explain
		for _, e in ipairs(CAPPED) do
			local lack = m_max(p["Missing" .. e .. "Resist"], 75 - p[e .. "Resist"], 0)
			if lack > 0 then
				local like = 0
				for _, o in ipairs(CAPPED) do if o ~= e then like = m_max(like, p[o .. "MaximumHitTaken"] * (100 - p[o .. "Resist"]) / m_max(100 - p[e .. "Resist"], 1)) end end
				if p[e .. "MaximumHitTaken"] < 2 * like then v = v - cost.res * lack end
			end
		end
		if p.immune == 0 then v = v - cost.chaos * p.MissingChaosResist end
		v = v - cost.attr * (p.LackStr + p.LackDex + p.LackInt) - cost.spirit * m_max(p.LackSpirit - spiritAllowed, 0) - cost.mana * p.LackMana
		if isPoe2 then
			local function thirst(net, pool, lasts) return net > 0 and THIRST * math.log(m_max(lasts * net / m_max(pool, 1), 1)) or 0 end
			v = v - thirst(p.ManaPerSecondCost - p.ManaRegenRecovery - p.ManaLeechGainRate, p.Mana, LASTS)
			v = v - thirst(p.LifePerSecondCost - p.LifeRegenRecovery - p.LifeLeechGainRate, p.Life, LIFE_LASTS)
		end
		-- the same sum done in another order differs in the last digits
		return math.floor(v * 1e6 + 0.5) / 1e6
	end
end

-- effect of a change between two profiles; weight 1 = damage only, 0 = survival only
local function change(a, b, weight)
	return { dps = pct(b.DPS, a.DPS), ehp = pct(b.TotalEHP, a.TotalEHP), life = b.Life - a.Life, es = b.EnergyShield - a.EnergyShield,
		problems = problems(a, b), score = worth(b, weight) - worth(a, weight), p = b }
end
-- what is still missing with an item on, wherever it should come from: another piece can bring it, so it is told apart from
-- how strong the item is
local STRENGTH = { res = 0, chaos = 0.15, attr = 0, spirit = 0, mana = 0 }
local function gapsOf(p)
	local list = {}
	for _, e in ipairs(CAPPED) do if p[e .. "Resist"] < 75 then t_insert(list, { k = e, n = 75 - p[e .. "Resist"], text = string.format("resistenza %s a %d%%", NAMES[e], p[e .. "Resist"]) }) end end
	for _, a in ipairs(ATTRIBUTES) do if p["Lack" .. a] > 0 then t_insert(list, { k = a, n = p["Lack" .. a], text = string.format("mancano %d %s", math.ceil(p["Lack" .. a]), a) }) end end
	local short = p.LackSpirit - spiritAllowed
	if short > 0 then t_insert(list, { k = "Spirit", n = short, text = string.format("mancano %d Spirit", math.ceil(short)) }) end
	return list
end
local function delta(before, o, weight) return change(before, profile(o), weight) end
-- the full list of differences is long: only for the results that are sent
local function finish(before, d)
	d.diff, d.p = diff(before, d.p), nil
	return d
end

local function strip(s) return (tostring(s or ""):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "")) end

local current -- true once a build is loaded
local quick = false -- leaves out the Full DPS, which costs several times the rest: only during a long search
-- `fresh`: made for what is equipped now, not for what was when the build was loaded
local function calculator(fresh)
	if not current then error("nessuna build caricata") end
	local calc = fresh and build.calcsTab.calcs.getMiscCalculator(build) or build.calcsTab:GetMiscCalculator()
	local function run(override) return calc(override or {}, not quick) end
	return run, profile(run())
end

---------------------------------------------------------------- items

-- PoE 2 has two sets of weapons. The main skill is used with one, and that is the one the figures are about. What the other
-- holds only counts for the skills used from there: using one brings up its own set, and what it has placed stays when going back.
local arms = {}
function arms.main()
	if not isPoe2 then return 1 end
	return build.skillsTab:GetSocketGroupWeaponSet(build.skillsTab.socketGroupList[build.mainSocketGroup])
end
function arms.of(slotName) return slotName:find("^Weapon %d") and (slotName:find("Swap") and 2 or tonumber(slotName:match("Set (%d)")) or 1) or nil end
function arms.hand(n, set)
	set = set or arms.main()
	return "Weapon " .. n .. (set == 2 and " Swap" or set == 3 and " Set 3" or "")
end
function arms.other() return arms.main() == 1 and 2 or 1 end
-- whether a slot is of the set the main skill does not use
function arms.spare(slotName)
	local set = isPoe2 and not slotName:find("Socket") and arms.of(slotName)
	return set and set == arms.other() or false
end
-- one name for the hands of every build, whatever set its main skill uses: "Weapon 1", or "Weapon 1 Swap" for the other set
function arms.role(slotName)
	return arms.of(slotName) and slotName:match("^Weapon %d") .. (arms.spare(slotName) and " Swap" or "") or slotName
end

local function slotShown(slot)
	if isPoe2 and slot.weaponSet then
		if slot.weaponSet ~= arms.main() then return false end
		if not slot.slotName:find("Socket") then return not slot.inactive end
	elseif slot.slotName:find("Swap") then return false end
	if slot.nodeId then
		local node = build.spec.nodes[slot.nodeId]
		return node and node.alloc
	end
	if slot.shown and type(slot.shown) == "function" then
		local ok, shown = pcall(slot.shown)
		if ok and not shown then return false end
	end
	return not slot.inactive
end

local function itemIn(slotName)
	local slot = build.itemsTab.slots[slotName]
	return slot and build.itemsTab.items[slot.selItemId]
end

local function lines(item)
	local out = {}
	for _, list in ipairs({ item.enchantModLines or {}, item.runeModLines or {}, item.implicitModLines or {}, item.explicitModLines or {} }) do
		for _, l in ipairs(list) do
			-- "Bonded" bonuses only work with a node that few builds take
			if item:CheckModLineVariant(l) and not l.line:find("^Bonded") then t_insert(out, strip(itemLib.formatModLine(l) or l.line)) end
		end
	end
	return out
end

local function nameOf(item)
	local n = item.title or item.name
	return (not n or n == "New Item") and item.baseName or n
end
local function fits(item, slotName)
	local set
	if slotName:find("^Weapon 2") and not slotName:find("Socket") then
		local first = arms.hand(1, arms.of(slotName))
		set = setmetatable({ [first] = { selItemId = build.itemsTab.slots[first].selItemId } }, { __index = build.itemsTab.activeItemSet })
	end
	return build.itemsTab:IsItemValidForSlot(item, slotName, set)
end
-- The modifiers as a search on the trade site needs them: the line, how it reads at its lowest and highest roll, where it comes
-- from, and `pick` when it is one of those that copies of the same unique item may have or not.
local function tradeLines(item)
	local out, names = {}, item.variantList or {}
	-- variants are also how the older versions of an item are kept
	local versions = false
	for _, name in ipairs(names) do versions = versions or name == "Current" or name:find("^Pre ") ~= nil end
	local function chosen(l)
		local n = 0
		for _ in pairs(l.variantList or {}) do n = n + 1 end
		return not versions and n > 0 and n < #names or nil
	end
	for _, from in ipairs({ { item.runeModLines, "rune" }, { item.enchantModLines, "enchant" }, { item.implicitModLines, "implicit" }, { item.explicitModLines, "explicit" } }) do
		for _, l in ipairs(from[1] or {}) do
			if item:CheckModLineVariant(l) and from[2] ~= "rune" and not l.rune then
				local function at(share) return strip(itemLib.applyRange(l.line, share, l.valueScalar)) end
				local ok, lo, hi = pcall(function() return at(0), at(1) end)
				t_insert(out, { text = ok and lo ~= hi and at(l.range or 0.5) or strip(l.line), kind = l.enchant and "enchant" or from[2], lo = ok and lo ~= hi and lo or nil, hi = ok and lo ~= hi and hi or nil, pick = chosen(l) })
			end
		end
	end
	return out
end
local function describeItem(item)
	-- a charm also has a bonus that some body armours give for good, instead of using it
	local always, env = nil, current and item.type == "Charm" and build.calcsTab.mainEnv
	if env and env.modDB:Flag(nil, "WildwoodEmpowermentsFromCharms") then
		always = data.charmEmpowerments[((item.rarity == "UNIQUE" or item.rarity == "RELIC") and item.title or item.baseName or ""):lower()]
	end
	local r, asks = item.requirements or {}, nil
	for _, a in ipairs(ATTRIBUTES) do local n = r[a:lower() .. "Mod"] or r[a:lower()] or 0; if n > 0 then asks = asks or {}; asks[a] = n end end
	return { asks = asks, always = always, trade = tradeLines(item), gear = item.base and (item.base.weapon and "weapon" or item.base.armour and "armour" or "other") or nil, name = nameOf(item), price = item.title and (item.rarity == "UNIQUE" or item.rarity == "RELIC") and PRICE[item.title] and PRICE[item.title].cost or nil, base = item.baseName, rarity = item.rarity, level = item.requirements and item.requirements.level or 0, ilvl = item.itemLevel, lines = lines(item), runes = item.runes and #item.runes > 0 and item.runes or nil }
end

local function newItem(raw)
	local ok, item = pcall(function() return new("Item"):Item(raw) end)
	if not ok or not item.base then return nil end
	item:BuildModList()
	return item
end

---------------------------------------------------------------- wearing other gear

-- Puts items on without touching the build: PoB reads the slots again on every calculation.
local original, lastFake = nil, 900000
local function grants(item, group)
	local first = group.gemList[1]
	for _, s in ipairs(item and item.grantedSkills or {}) do if first and s.skillId == first.skillId then return true end end
	return false
end
-- skills that come from the item in a slot go away with it
local function itemGroups(slotName)
	local out = {}
	for _, g in ipairs(build.skillsTab.socketGroupList) do
		if g.slot == slotName and g.enabled and type(g.source) == "string" and g.source:find("^Item:") then t_insert(out, g) end
	end
	return out
end
-- Path of Building adds the skills an item grants only once it is worn: without this, what is worn today would count
-- with its skill and every candidate without. Returns the groups it has added, to be taken back afterwards.
local function lend(slotName, item, groups)
	local list = {}
	for _, s in ipairs(item and item.grantedSkills or {}) do
		local skill = data.skills[s.skillId]
		-- those that ask for a kind of item come and go by their own rules
		local known = not skill or s.itemRequirement
		for _, g in ipairs(groups) do known = known or g.gemList[1] and g.gemList[1].skillId == s.skillId end
		if not known then
			local gem = { skillId = s.skillId, nameSpec = skill.name, level = s.level, quality = 0, enabled = true, enableGlobal1 = true, fromItem = true, noSupports = s.noSupports, triggered = s.triggered, triggerChance = s.triggerChance }
			local group = { label = "", enabled = true, gemList = { gem }, source = s.source or item.modSource or "Item:0:", slot = slotName, sourceItem = item, noSupports = s.noSupports }
			local set = isPoe2 and arms.of(slotName)
			for n = 1, set and 3 or 0 do group["set" .. n] = n == set end
			t_insert(build.skillsTab.socketGroupList, group)
			t_insert(list, group)
			if not pcall(build.skillsTab.ProcessSocketGroup, build.skillsTab, group) then group.enabled = false end
		end
	end
	return list
end
local function takeBack(list)
	local all = build.skillsTab.socketGroupList
	for _, g in ipairs(list or {}) do for i = #all, 1, -1 do if all[i] == g then table.remove(all, i) end end end
end
local function setSlot(slot, id)
	if (slot.selItemId or 0) > 900000 then build.itemsTab.items[slot.selItemId] = nil end
	slot.selItemId = id
	if slot.nodeId then build.spec.jewels[slot.nodeId] = id end
end
local function place(slotName, item)
	local slot = build.itemsTab.slots[slotName]
	if not slot then return end
	original = original or { slots = {}, groups = {}, lent = {} }
	if not original.slots[slotName] then
		original.slots[slotName] = slot.selItemId or 0
		original.groups[slotName] = itemGroups(slotName)
	end
	local id = 0
	if item then lastFake = lastFake + 1; id = lastFake; build.itemsTab.items[id] = useful(item) end
	setSlot(slot, id)
	for _, g in ipairs(original.groups[slotName]) do g.enabled = grants(item, g) end
	takeBack(original.lent[slotName])
	original.lent[slotName] = lend(slotName, item, original.groups[slotName])
end
local function undress()
	if not original then return end
	for name, id in pairs(original.slots) do setSlot(build.itemsTab.slots[name], id) end
	for _, list in pairs(original.lent) do takeBack(list) end
	for _, list in pairs(original.groups) do for _, g in ipairs(list) do g.enabled = true end end
	original = nil
end
-- what the player really has in a slot
local function owned(slotName)
	local slot = build.itemsTab.slots[slotName]
	return slot and build.itemsTab.items[original and original.slots[slotName] or slot.selItemId]
end
-- keeps the anoint, the eldritch implicits and, in empty sockets, the runes of what is worn: an item found around is judged as it
-- will be worn. Returns what it took from there. `bare`: without the runes, for a search that chooses its own.
local function carry(item, slotName, bare)
	local tab, copyFrom = build.itemsTab, build.itemsTab.CopyAnointsAndAugments or build.itemsTab.CopyAnointsAndEldritchImplicits
	if not copyFrom then error("questa versione di PoB non sa riportare anoint e rune") end
	local function has()
		local runes = 0
		for _, r in ipairs(item.runes or {}) do if r ~= "None" then runes = runes + 1 end end
		return #(item.enchantModLines or {}), runes, #(item.implicitModLines or {})
	end
	local enchants, runes, implicits = has()
	local slot = build.itemsTab.slots[slotName]
	local now = slot.selItemId
	slot.selItemId = original and original.slots[slotName] or now
	pcall(copyFrom, tab, item, not bare or not isPoe2, false, slotName)
	slot.selItemId = now
	local e, r, i = has()
	local kept = {}
	if e > enchants then t_insert(kept, item.type == "Amulet" and "anoint" or "enchant") end
	if r > runes then t_insert(kept, "rune") end
	if i ~= implicits then t_insert(kept, "impliciti dell'Exarch e dell'Eater") end
	return kept[1] and kept or nil
end

local function output(calc, slotName, item)
	local groups, was = { unpack(original and original.groups[slotName] or itemGroups(slotName)) }, {}
	for _, g in ipairs(original and original.lent[slotName] or {}) do t_insert(groups, g) end
	for i, g in ipairs(groups) do was[i], g.enabled = g.enabled, grants(item, g) end
	local lent = lend(slotName, item, groups)
	local ok, o = pcall(calc, { repSlotName = slotName, repItem = useful(item) })
	takeBack(lent)
	for i, g in ipairs(groups) do g.enabled = was[i] end
	if not ok then error(o, 0) end
	return o
end
local function testItem(calc, before, slotName, item, weight) return delta(before, output(calc, slotName, item), weight) end

-- how much each line of an item is worth where it is worn: the build with it against the same item without it
local function lineValues(calc, slotName, item, with, weight)
	local out = {}
	local function without(text, remove, asks)
		local copy = newItem(item:BuildRaw())
		if not copy or not remove(copy) then return end
		copy:BuildAndParseRaw()
		copy:BuildModList()
		local ok, o = pcall(output, calc, slotName, copy)
		if not ok then return end
		local bare = profile(o)
		local d = change(bare, with, weight)
		t_insert(out, { text = text, dps = d.dps, ehp = d.ehp, score = d.score, diff = diff(bare, with), needed = problems(with, bare), asks = asks })
	end
	for _, kind in ipairs({ "enchantModLines", "implicitModLines", "explicitModLines" }) do
		for i, l in ipairs(item[kind] or {}) do
			if item:CheckModLineVariant(l) then
				local text = strip(itemLib.formatModLine(l) or l.line)
				if l.extra or not l.modList or not l.modList[1] then t_insert(out, { text = text, unknown = true })
				else without(text, function(copy) return copy[kind][i] and table.remove(copy[kind], i) end, unfit(l.modList)) end
			end
		end
	end
	for i, name in ipairs(item.runes or {}) do
		if name ~= "None" then
			local text = {}
			local ok, valid = pcall(function() return build.itemsTab:GetValidRunesForItem(item) end)
			for _, r in ipairs(ok and valid or {}) do if r.name == name then for _, l in ipairs(r.lines) do if not l:find("^Bonded") then t_insert(text, l) end end end end
			without(name .. (text[1] and ": " .. table.concat(text, " / ") or ""), function(copy) copy.runes[i] = "None"; copy:UpdateRunes(); return true end)
		end
	end
	return out
end

---------------------------------------------------------------- how the build works

-- Path of Building adds up what it is told: it does not know who sets off an explosion, whether a hit can chill or whether
-- somebody who shoots standing still will ever meet the condition of a gem. What it cannot know is worked out here once per
-- build, shown to the player, who can correct it, and used to judge every suggestion.
-- plan = { part, parts, auto, crit, critNow, critWhy, critAuto, style, styleAuto, area, melee, hits, damage, needs, pieces, ignored }
local ELEMENTAL = { "Physical", "Fire", "Cold", "Lightning", "Chaos" }
local function mainSkill() local env = build.calcsTab.mainEnv; return env and env.player.mainSkill end
local function recalculate() build.buildFlag = true; runCallback("OnFrame") end
local function skillIs(effect, kind) return effect.skillTypes and SkillType[kind] and effect.skillTypes[SkillType[kind]] or false end

-- A skill can do several things, each with its own damage: an arrow, the cloud it leaves, its explosion. Path of Building measures one.
local function partsOf(skill)
	local effect, gem = skill.activeEffect.grantedEffect, skill.activeEffect.srcInstance
	if not gem then return nil end
	local names, get, set = {}, nil, nil
	if isPoe2 then
		for i, x in ipairs(effect.statSets or {}) do names[i] = strip(x.label or effect.name) end
		get = function() return gem.statSet and gem.statSet[effect.id] or 1 end
		set = function(i) gem.statSet = gem.statSet or {}; gem.statSet[effect.id] = i end
	else
		for i, x in ipairs(effect.parts or {}) do names[i] = strip(x.name) end
		get = function() return gem.skillPart or 1 end
		set = function(i) gem.skillPart = i end
	end
	if #names < 2 then return nil end
	return names, get, set
end
-- Parts that ask for something more than using the skill: an infusion, a charge, stealth, the third hit in a row.
-- Path of Building measures them as if it were there every time, so they are left to the player to choose.
local UNSURE = { "Infused", "Charged", "Enhanced", "Improved", "Perfect", "Enraged", "Ambushing", "Stealth", "Readied", "^Vs ", "Empowered", "Final", "Third", "Fourth", "Icy Blast", "Tempest", "Ice Bolts", "Lightning Bolts" }
local function unsure(name) for _, w in ipairs(UNSURE) do if name:find(w) then return true end end return false end
-- Measures the part that does the damage. Imported from the game, a build always has the first one chosen: that alone is no choice.
local function choosePart(wish)
	local names, get, set = partsOf(mainSkill())
	if not names then return nil end
	local now, list, top = get(), {}, nil
	-- every one asks for the whole build again: the one already there is read as it is, and the last one measured may be the one to keep
	local shown = names[now] and now or nil
	if shown then list[now] = { name = names[now], dps = dpsOf(build.calcsTab.mainOutput) } end
	for i, name in ipairs(names) do
		if i ~= now then
			set(i)
			recalculate()
			list[i], shown = { name = name, dps = dpsOf(build.calcsTab.mainOutput) }, i
		end
	end
	for i, x in ipairs(list) do if not top or x.dps > list[top].dps and not unsure(x.name) then top = i end end
	-- damage over time comes on top of the hit that brings it: being the larger one is enough
	local margin = list[top].name:lower():find("over time") and 1 or 1.5
	local want = wish and list[wish] and wish or isPoe2 and now == 1 and list[top].dps > margin * list[1].dps and top or now
	if want ~= shown then set(want); recalculate() end
	return want, list, want ~= now and not wish or nil
end

-- What sets off the clouds and the like that wait for a Detonator. The game counts as one the ground that burns, too.
local function detonates(effect)
	return skillIs(effect, "Detonator") or (effect.description or ""):find("Ignited Ground") ~= nil
end
-- Ground set on fire by a piece of gear and not by a skill: its line, and the charm it comes from. Some body armours give for good
-- the bonus of the charms worn.
local function trailOf(item)
	if not item or item.type == "Charm" or item.type == "Flask" then return nil end
	for _, l in ipairs(item.explicitModLines or {}) do
		if item:CheckModLineVariant(l) then
			if l.line:find("^Drop Ignited Ground") then return strip(l.line) end
			if l.modList and l.modList[1] and l.modList[1].name == "WildwoodEmpowermentsFromCharms" then
				for key, name in ordered(build.calcsTab.mainEnv.charmEmpowerments or {}) do
					for _, line in ipairs(data.charmEmpowerments[key] or {}) do if line:find("^Drop Ignited Ground") then return line, name end end
				end
			end
		end
	end
end
-- the skills in use: { effect, slot of the item that gives it }
local function activeSkills()
	local out = {}
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		if g.enabled then
			for _, gem in ipairs(g.gemList) do
				local e = gem.enabled and (gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect or data.skills[gem.skillId])
				if e and not e.support then t_insert(out, { effect = e, slot = type(g.source) == "string" and g.source:find("^Item:") and g.slot or nil, main = i == build.mainSocketGroup }) end
			end
		end
	end
	return out
end

-- Modifiers that Path of Building counts as if the hits of the build did what they ask for, or as if nobody ever hit back:
-- what is missing for a modifier to do anything: a kind of damage, "NotHit", "crit", or "Charm" for those that only last as long as one
local function barren(mod)
	if not plan then return nil end
	for _, tag in ipairs(mod) do
		if tag.type == "Condition" then
			if tag.neg and tag.var == "BeenHitRecently" then return "NotHit" end
			if not tag.neg and tag.var == "UsingCharm" then return "Charm" end
			if not tag.neg and tag.var == "CriticalStrike" and plan.crit == false then return "crit" end
		end
	end
	local asks = plan.hits and mod.name == "ChillEffectIncDamageTaken" and "Cold"
	return asks and not plan.hits[asks] and asks or nil
end
-- What some unique items ask for in exchange, that no figure shows. `out`: they need a build made for them, so they are not
-- proposed unless they are already worn. To look at every league, together with the supports below.
PRICE = isPoe2 and {
	["Nightscale"] = { out = function(p) return not p.crit end, cost = "senza critici recenti non rigeneri più mana" },
	["Southbound"] = { out = function(p) return not (p.hits and p.hits.Cold) end, cost = "i tuoi colpi uccidono solo nemici congelati" },
	["Spinehail"] = { out = function(p) return not p.minion end, cost = "ogni attacco sacrifica un minion: senza minion non dà niente" },
	["Hiltless"] = { cost = "ogni attacco ti toglie l'8% della vita massima" },
	["Demon Stitcher"] = { cost = "ogni spell ti toglie una parte della vita massima" },
	["Hand of Weeping Black"] = { cost = "ogni zombie evocato ti toglie il 20% di vita ed Energy Shield" },
	["Scold's Bridle"] = { cost = "il mana speso ti torna addosso come danno fisico" },
	["Indigon"] = { cost = "il mana si recupera solo con la rigenerazione: niente flask né leech" },
	["Reverie"] = { cost = "niente Life Flask, o molto meno efficaci" },
	["Cat O' Nine Tails"] = { cost = "la vita, senza flask, si recupera solo fino al 35%" },
	["Fairgraves' Curse"] = { cost = "i proiettili arrivano a metà distanza" },
	["Immaculate Adherence"] = { cost = "le abilità costano Divinity, e ogni item corrotto la riduce" },
	["Decree of Acuity"] = { cost = "sei sempre accecato: colpisci di meno" },
	["Makoto"] = { cost = "ti fa danno da caos finché non usi un'abilità col tempismo giusto" },
	["Ab Aeterno"] = { cost = "ogni schivata ti rallenta del 10% per venti secondi" },
	["Nebuloch"] = { cost = "ogni attacco consuma un'Endurance Charge: senza cariche perdi il bonus" },
	["The Last Lament"] = { cost = "per non consumare l'ultimo dardo paghi 300 vita" },
	["The Black Insignia"] = { cost = "il Tailwind sparisce quando ti colpiscono" },
	["The Black Doubt"] = { cost = "il mana si consuma per ridarti vita quando non è piena" },
	["Hyrri's Ire"] = { cost = "l'evasione doppia vale solo se non ti hanno colpito da poco: qui non la conto" },
	["Vow of Naoma"] = { cost = "il danno ridotto vale solo se non ti hanno colpito da poco: qui non lo conto" },
	["Shackles of the Wretched"] = { cost = "le tue maledizioni tornano addosso a te" },
	["The Knight-errant"] = { cost = "armatura ed evasione doppie si alternano ogni cinque secondi: il calcolo le conta insieme" },
	["Gamblesprint"] = { cost = "la velocità cambia a caso ogni volta che ti colpiscono" },
	["The Wanderer"] = { cost = "la rarità del loot non può salire" },
	["Asphyxia's Wrath"] = { cost = "il danno arriva dal Chill: serve chi faccia danno da freddo" },
} or {
	["Annihilation's Approach"] = { out = true, cost = "per avere Adrenaline devi stare nel fuoco che lasci, e prendi 6000 danni al secondo: serve una build fatta per reggerlo" },
	["Screams of the Desiccated"] = { out = true, cost = "i bonus ci sono solo finché non hai nessuna flask attiva: dovresti rinunciare alle flask" },
	["Southbound"] = { out = function(p) return not (p.hits and p.hits.Cold) end, cost = "i tuoi colpi uccidono solo nemici congelati" },
	["Bound Fate"] = { out = true, cost = "ogni cinque secondi tocca a un effetto diverso, e uno è ricevere solo critici: il calcolo li conta tutti insieme" },
	["Vulconus"] = { cost = "Avatar of Fire va e viene: metà del tempo il danno cambia" }, ["Augyre"] = { cost = "Elemental Overload e Resolute Technique si alternano ogni otto secondi" }, ["Arborix"] = { cost = "Iron Reflexes va e viene, e le altre abilità di movimento non si possono usare" },
	["Gruthkul's Pelt"] = { cost = "non puoi più usare spell" }, ["Sublime Vision"] = { cost = "tutte le altre aure si spengono" }, ["Gamblesprint"] = { cost = "la velocità cambia a caso ogni volta che ti colpiscono: puoi anche rallentare" },
	["Speaker's Wreath"] = { cost = "i colpi dei minion uccidono solo nemici in fiamme" },
	["Ralakesh's Impatience"] = { cost = "le cariche spariscono appena ti muovi" },
	["Replica Badge of the Brotherhood"] = { cost = "perdi cariche quando guadagni Fortification" }, ["Badge of the Brotherhood"] = { cost = "le abilità di movimento possono toglierti le cariche" },
	["Romira's Banquet"] = { cost = "ogni critico ti toglie tutte le Power Charge" }, ["Malachai's Loop"] = { cost = "al massimo delle Power Charge le perdi tutte" },
	["Kintsugi"] = { cost = "il danno ridotto vale solo se non ti hanno colpito da poco: qui non lo conto" },
	["Daresso's Defiance"] = { cost = "ogni colpo che prendi ti toglie tutte le Endurance Charge" },
	["Apep's Rage"] = { cost = "ogni abilità ti toglie altri 40 mana" }, ["Voidbringer"] = { cost = "ogni abilità ti toglie altro mana" },
	["Mind of the Council"] = { cost = "ogni attacco ti toglie il 3% del mana" },
	["Rathpith Globe"] = { cost = "ogni spell ti toglie una parte della vita" }, ["Demon Stitcher"] = { cost = "ogni spell ti toglie una parte della vita" },
	["Death's Oath"] = { cost = "a ogni uccisione prendi danno da caos" },
	["Chains of Command"] = { cost = "non puoi avere altri minion oltre a quelli animati" }, ["The Dark Monarch"] = { cost = "puoi avere un solo tipo di minion" },
	["The Primordial Chain"] = { cost = "non puoi avere minion che non siano golem" }, ["Wraithlord"] = { cost = "non puoi avere minion che non siano spettri" },
	["Tavukai"] = { cost = "i Raging Spirit perdono un quinto della vita al secondo" },
	["Shackles of the Wretched"] = { cost = "le maledizioni dei socket tornano addosso a te" }, ["Rotblood Promise"] = { cost = "le aure di maledizione dei socket colpiscono anche te" },
	["Skin of the Lords"] = { cost = "accetta solo gemme corrotte, e i colori dei socket non si cambiano" },
	["The Fledgling"] = { cost = "i proiettili non colpiscono i nemici vicini" },
	["Replica Tulfall"] = { cost = "al massimo delle Power Charge prendi danno da freddo" },
	["Infractem"] = { cost = "non puoi recuperare vita o mana con il leech" },
	["The Agnostic"] = { cost = "il mana si consuma per ridarti vita quando non è piena" },
}
-- an item made for another kind of build: it is not proposed, unless it is worn already
local function forOthers(u)
	local p = PRICE[u.title]
	if not p or not p.out or type(p.out) == "function" and not (plan and p.out(plan)) then return false end
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		local worn = build.itemsTab.items[slot.selItemId]
		if worn and worn.title == u.title then return false end
	end
	return true
end
-- why a line does nothing here: the damage it asks for, or "crit"
function unfit(list)
	local crit = plan and plan.crit == false
	for _, m in ipairs(list) do
		if barren(m) then return barren(m) end
		crit = crit and (m.name == "CritChance" or m.name == "CritMultiplier")
	end
	return crit and "crit" or nil
end
local lean = setmetatable({}, { __mode = "k" })
-- the item without what the build can get nothing from
function useful(item)
	if not item or not plan then return item end
	local known = lean[item]
	if known and known.plan == plan then return known.item end
	local found, out = false, item
	local function without(list)
		local kept
		for i, m in ipairs(list or {}) do
			if barren(m) then
				found = true
				if not kept then kept = new("ModList"):ModList(); for k = 1, i - 1 do kept:AddMod(list[k]) end end
			elseif kept then kept:AddMod(m) end
		end
		return kept or list
	end
	local one, many = without(item.modList), item.slotModList and {}
	for n, list in pairs(item.slotModList or {}) do many[n] = without(list) end
	if found then out = setmetatable({ modList = one, slotModList = many }, { __index = item, __newindex = item, whole = item }) end
	lean[item] = { plan = plan, item = out }
	return out
end

-- Whether the build goes for critical hits: its tree and gems tell, not the gear, which is what is being chosen.
local function goesForCrits()
	local chance, bonus, nodes, points = 0, 0, 0, 0
	for _, n in pairs(build.spec.allocNodes) do
		local mine = false
		if n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then points = points + 1 end
		for _, m in ipairs(n.modList or {}) do
			if (m.name == "CritChance" or m.name == "CritMultiplier") and type(m.value) == "number" and m.value > 0 then
				mine = true
				if m.name == "CritChance" then chance = chance + m.value else bonus = bonus + m.value end
			end
		end
		if mine then nodes = nodes + 1 end
	end
	local gems, group = {}, build.skillsTab.socketGroupList[build.mainSocketGroup]
	for _, gem in ipairs(group and group.gemList or {}) do
		local e = gem.enabled and gem.gemData and gem.gemData.grantedEffect
		if e and e.support and (e.name:find("Critical") or (e.description or ""):find("Critically Hit more")) then t_insert(gems, e.name) end
	end
	local now = num(build.calcsTab.mainOutput.CritChance)
	-- a tree still to be filled in says nothing
	if points < 25 and #gems == 0 and now < 30 then return nil, { nodes = nodes, points = points, now = now } end
	return #gems > 0 or now >= 30 or chance + 2 * bonus >= 100 or nodes >= 8, { nodes = nodes, points = points, now = now, gem = gems[1] }
end

-- The state of the enemy that the configuration of Path of Building takes for granted, and the kind of damage that causes it.
local STATES = { Chilled = "Cold", Frozen = "Cold", Shocked = "Lightning", Electrocuted = "Lightning", Ignited = "Fire" }
-- Whether anything the build does can cause it: the hits of the main skill or another skill that deals that damage.
local WORDS = { Cold = { "Chill", "Freeze" }, Lightning = { "Shock", "Electrocute" }, Fire = { "Ignite" } }
local function saysSo(kind, line)
	for _, w in ipairs(WORDS[kind]) do
		if line:find("^" .. w) or line:find("[ (]" .. w .. " ") and not line:find("Duration") and not line:find("Magnitude") or line:find("are " .. w) or line:find(w .. "e?d Ground") then return true end
	end
end
local function causes(kind, p, active)
	if p.minion or not p.hits or p.hits[kind] then return true end
	local db = build.calcsTab.mainEnv.player.modDB
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		local item = slotShown(slot) and build.itemsTab.items[slot.selItemId]
		for _, l in ipairs(item and item.rarity ~= "RARE" and item.rarity ~= "MAGIC" and lines(item) or {}) do if saysSo(kind, l) then return true end end
	end
	if db:Flag(nil, "DealNo" .. kind) then return false end
	for _, s in ipairs(active) do
		if (skillIs(s.effect, kind) or skillIs(s.effect, "CreatesMinion")) and s.effect.name ~= p.skill then return true end
	end
	for _, flag in ipairs({ "FireCanChill", "LightningCanChill", "ChaosCanChill", "PhysicalCanChill", "FireCanFreeze", "FireCanShock", "ColdCanShock", "ChaosCanShock", "PhysicalCanShock", "ColdCanIgnite", "LightningCanIgnite", "ChaosCanIgnite", "PhysicalCanIgnite" }) do
		if db:Flag(nil, flag) then return true end
	end
	return false
end

local function readPlan(wish)
	-- once more after a change: what was left out the last time comes back first
	if plan then
		for id, item in pairs(build.itemsTab.items) do local whole = getmetatable(item); if whole and whole.whole then build.itemsTab.items[id] = whole.whole end end
		if #plan.ignored > 0 then build.configTab:BuildModList() end
		plan = nil
		recalculate()
	end
	local skill = mainSkill()
	if not skill or not skill.activeEffect or not skill.activeEffect.srcInstance then return end
	wish = wish or {}
	local part, parts, auto = choosePart(wish.skill == skill.activeEffect.grantedEffect.name and wish.part or nil)
	skill = mainSkill()
	local effect, o = skill.activeEffect.grantedEffect, build.calcsTab.mainOutput
	local flags = isPoe2 and skill.activeEffect.statSet and skill.activeEffect.statSet.skillFlags or skill.skillFlags or {}
	local p = { skill = effect.name, part = part, parts = parts, auto = auto, melee = flags.melee and true or false,
		projectile = flags.projectile and true or false, spell = flags.spell and true or false, minion = o.Minion and num(o.Minion.CombinedDPS) > num(o.CombinedDPS) or false,
		ground = skillIs(effect, "GroundTargetedProjectile") or skillIs(effect, "Grenade"), cooldown = num(o.Cooldown) > 0 or nil, thirsty = num(o.ManaPerSecondCost) > num(o.ManaRegenRecovery) + num(o.ManaLeechGainRate) or nil, damage = {}, needs = {}, pieces = {}, ignored = {} }
	local hit, all = {}, 0
	local function struck(from, kind)
		local v = num(from[kind .. "HitAverage"])
		for _, hand in ipairs({ "MainHand", "OffHand" }) do if type(from[hand]) == "table" then v = m_max(v, num(from[hand][kind .. "HitAverage"])) end end
		return v
	end
	for _, kind in ipairs(ELEMENTAL) do hit[kind] = struck(o, kind); all = all + hit[kind] end
	local other = p.minion and build.calcsTab.mainEnv.minion and build.calcsTab.mainEnv.minion.mainSkill
	p.wide = other and (isPoe2 and other.activeEffect.statSet and other.activeEffect.statSet.skillFlags or other.skillFlags or {}).area or nil
	if all > 0 and not p.minion then
		p.hits = {}
		for _, kind in ipairs(ELEMENTAL) do
			if hit[kind] / all > 0.01 then p.hits[kind] = true; t_insert(p.damage, { type = kind, share = hit[kind] / all }) end
		end
		t_sort(p.damage, function(a, b) return a.share > b.share end)
	end
	p.dot = num(o.TotalDot) > num(o.TotalDPS) or nil
	p.area = flags.area and (flags.hit or p.dot) and true or false
	-- no hits, or hits of somebody else: what it burns with, or what the minions deal, is only told
	if all == 0 or p.minion then
		local sum, deals = 0, {}
		for _, kind in ipairs(ELEMENTAL) do deals[kind] = p.minion and struck(o.Minion, kind) or num(o[kind .. "Dot"]); sum = sum + deals[kind] end
		for _, kind in ipairs(ELEMENTAL) do if deals[kind] > 0.01 * sum then t_insert(p.damage, { type = kind, share = deals[kind] / sum }) end end
		t_sort(p.damage, function(a, b) return a.share > b.share end)
	end
	p.crit, p.critWhy = goesForCrits()
	if p.minion then p.crit = nil end
	p.critAuto = p.crit
	if type(wish.crit) == "boolean" then p.crit = wish.crit end
	-- what spins around while walking, or burns around whoever carries it, is used on the move
	local walks = skillIs(effect, "Movement") and skillIs(effect, "Channel") or p.dot and skillIs(effect, "Buff")
	p.once = p.dot and skillIs(effect, "Buff") or nil
	-- nobody picks a support that only works up close to shoot from afar
	for _, gem in ipairs((build.skillsTab.socketGroupList[build.mainSocketGroup] or {}).gemList or {}) do
		local e = gem.enabled and (gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect)
		if e and e.support and e.name:find("^Close Combat") then p.styleWhy = e.name end
	end
	p.styleAuto = p.minion and "minion" or walks and "moving" or (p.melee or p.styleWhy) and "melee" or "still"
	p.style = wish.style or p.styleAuto
	-- who sets off what the skill leaves on the ground
	local active, copied = activeSkills(), skillIs(effect, "Projectile") and not skillIs(effect, "Spell")
	local waits = (effect.description or ""):find("hit by a %[?Detonator") ~= nil
	if waits then
		local by, spark = {}, nil
		for _, s in ipairs(active) do
			if s.effect ~= effect and detonates(s.effect) then t_insert(by, { skill = s.effect.name, slot = s.slot }) end
			if s.effect ~= effect and skillIs(s.effect, "Fire") and skillIs(s.effect, "Area") and not skillIs(s.effect, "Persistent") then spark = s end
		end
		for _, n in pairs(build.spec.allocNodes) do
			if table.concat(n.sd or {}, " "):find("Fire Skills are Detonators") then t_insert(by, { node = n.dn, skill = spark and spark.effect.name or nil, slot = spark and spark.slot or nil, idle = not spark or nil }) end
		end
		for _, slot in ipairs(build.itemsTab.orderedSlots) do
			local item = slotShown(slot) and build.itemsTab.items[slot.selItemId]
			local text, charm = trailOf(item)
			if text then
				t_insert(by, { item = nameOf(item), charm = charm, slot = slot.slotName, text = text })
				p.pieces[slot.slotName] = { slot = slot.slotName, item = nameOf(item), skill = charm or nameOf(item), why = "ground" }
			end
		end
		local ok = false
		for _, b in ipairs(by) do ok = ok or not b.idle end
		t_insert(p.needs, { what = "detonator", by = by, ok = ok })
	end
	-- unique items that give a skill are worn for that skill, and what it does for the main one is not in the figures
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		local item = (slotShown(slot) or arms.spare(slot.slotName)) and build.itemsTab.items[slot.selItemId]
		if item and (item.rarity == "UNIQUE" or item.rarity == "RELIC") and not p.pieces[slot.slotName] then
			for _, s in ipairs(item.grantedSkills or {}) do
				local e = data.skills[s.skillId]
				if e and not e.support and not e.hidden and e.name and e ~= effect then
					local text, copies = e.description or "", false
					for _, pattern in ipairs({ "Arrows[^.]*fired at", "Projectiles[^.]*fired at", "copied Projectiles", "copies? of [^.]*Projectile" }) do copies = copies or text:find(pattern) ~= nil end
					local why = waits and detonates(e) and "detonator" or copied and copies and "copies" or "skill"
					p.pieces[slot.slotName] = { slot = slot.slotName, item = nameOf(item), skill = e.name, why = why, other = arms.spare(slot.slotName) or nil }
					break
				end
			end
		end
	end
	plan = p
	local chance, bonus = num(o.PreEffectiveCritChance), num(o.CritMultiplier)
	if p.crit == false and chance > 0 and chance < 100 and bonus > 1 then
		p.critNow = num(o.CritEffect) > 0 and num(o.CritEffect) or 1 + num(o.CritChance) / 100 * (bonus - 1)
		p.critMods = { modLib.createMod("CritChance", "OVERRIDE", chance, "Hub"), modLib.createMod("CritMultiplier", "OVERRIDE", isPoe2 and (bonus - 1) * 100 or bonus * 100, "Hub") }
	end
	local changed = false
	for state, kind in ordered(STATES) do
		local list, ticked = build.configTab.enemyModList, false
		for _, m in ipairs(list) do if m.name == "Condition:" .. state and m.source == "Config" then ticked = true end end
		if ticked and not causes(kind, p, active) then
			for i = #list, 1, -1 do if list[i].name:find("^Condition:" .. state) or state == "Chilled" and list[i].name == "ChillVal" or state == "Shocked" and list[i].name == "ShockVal" then table.remove(list, i) end end
			t_insert(p.ignored, { state = state, asks = kind })
			changed = true
		end
	end
	-- lines the build can do nothing with, on what is worn
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		local item = slotShown(slot) and build.itemsTab.items[slot.selItemId]
		for _, kind in ipairs(item and { "implicitModLines", "explicitModLines" } or {}) do
			for _, l in ipairs(item[kind] or {}) do
				for _, m in ipairs(l.modList or {}) do if barren(m) then t_insert(p.ignored, { slot = slot.slotName, item = nameOf(item), line = strip(l.line), asks = barren(m) }) break end end
			end
		end
	end
	for id, item in pairs(build.itemsTab.items) do
		local lighter = useful(item)
		if lighter ~= item then build.itemsTab.items[id], changed = lighter, true end
	end
	if changed then recalculate() end
end
-- A build that does not go for critical hits gets next to nothing from a modifier or two about them. While looking for what
-- to suggest they stay what they are today, so that nothing about them moves the figures; what the player tries by hand counts in full.
local function holdCrits(on)
	local list = build and build.configTab and build.configTab.modList
	if on and not still and plan and plan.critMods then
		still = plan.critMods
		for _, m in ipairs(still) do t_insert(list, m) end
	elseif not on and still then
		for i = #list, 1, -1 do for _, m in ipairs(still) do if list[i] == m then table.remove(list, i) break end end end
		still = nil
	end
end
-- as it is shown: the pieces in a list
local function planView()
	if not plan then return nil end
	local out, pieces = {}, {}
	for k, v in pairs(plan) do out[k] = v end
	for _, x in ordered(plan.pieces) do t_insert(pieces, x) end
	out.pieces, out.hits, out.critMods, out.critNow = pieces, nil, nil, nil
	return out
end

---------------------------------------------------------------- what a support asks for and what it gives beyond damage

-- Path of Building counts the bonus of these supports as if their condition always held. How much of it is left depends on how
-- the build is played: `ask` is one of ASK, `cost` what it means at the table. Names without the numeral, to look at every league.
local ASK = {
	moving = function(p) return p.style == "moving" and 0.8 or 0 end,
	still = function(p) return p.style == "still" and 0.8 or 0 end,
	close = function(p) return (p.melee or p.style == "melee") and 1 or p.style == "moving" and 0.4 or 0 end,
	far = function(p) return (p.melee or p.style == "melee") and 0 or 1 end,
	crits = function(p) return p.crit == false and 0 or 1 end,
	minions = function(p) return p.minion and 1 or 0 end,
	ownRules = function() return 0 end, -- another way of playing, not a gem to add
	often = function() return 0.6 end,
	sometimes = function() return 0.3 end,
	spending = function(p) return p.once and 0 or 0.8 end, -- comes back by paying for the skill over and over
	shield = function() return num(build.calcsTab.mainOutput.EnergyShield) >= 300 and 1 or 0 end,
}
local SENSE = isPoe2 and {
	["Hit and Run"] = { ask = "moving", cost = "puoi usare l'abilità solo dopo esserti spostato di un tratto: a ogni colpo devi correre" },
	["Momentum"] = { ask = "moving", cost = "il danno arriva solo se ti sposti abbastanza mentre usi l'abilità" },
	["Volt"] = { ask = "moving", cost = "si carica solo mentre ti muovi" },
	["Dauntless"] = { ask = "still", cost = "l'abilità parte solo dopo che sei rimasto fermo: ogni schivata azzera l'attesa" },
	["Stoicism"] = { ask = "still", cost = "il bonus sale un po' alla volta e sparisce a ogni schivata" },
	["Close Combat"] = { ask = "close", cost = "vale solo addosso al nemico" },
	["Longshot"] = { ask = "far", far = true, cost = "vale da lontano: addosso al nemico non dà niente" },
	["Overreach"] = { ask = "far", cost = "meno precisione contro i nemici vicini" },
	["Zerphi's Infamy"] = { ask = "ownRules", cost = "l'abilità richiede Glory, che si accumula spendendo vita: non puoi più usarla di continuo" },
	["Meginord's Pride"] = { ask = "ownRules", cost = "l'abilità richiede Glory: non puoi più usarla di continuo" },
	["Combo Finisher"] = { ask = "ownRules", cost = "l'abilità parte solo dopo aver accumulato Combo con altri colpi" },
	["Culmination"] = { ask = "ownRules", cost = "il danno arriva solo con la Combo fatta da altri attacchi in mischia" },
	["Garukhan's Resolve"] = { ask = "ownRules", cost = "l'abilità parte solo dopo aver accumulato Combo con altri colpi" },
	["Vruun's Inevitability"] = { ask = "ownRules", cost = "serve Combo fatta da altri attacchi in mischia" },
	["Ancestral Aid"] = { ask = "ownRules", cost = "l'abilità parte solo dopo aver bloccato un certo numero di colpi" },
	["Cadence"] = { ask = "ownRules", cost = "se la usi troppo spesso l'abilità si blocca: non va bene per quella con cui fai danno di continuo" },
	["Einhar's Beastrite"] = { ask = "ownRules", cost = "l'abilità non fa danno finché il nemico non è a vita bassa" },
	["Hourglass"] = { ask = "ownRules", cost = "dà all'abilità un cooldown lungo" },
	["Excise"] = { ask = "ownRules", cost = "dà all'abilità un cooldown lungo" },
	["Execrate"] = { ask = "ownRules", cost = "dà all'abilità un cooldown lungo" },
	["Expanse"] = { ask = "ownRules", cost = "dà all'abilità un cooldown lungo" },
	["Burst Nova"] = { ask = "ownRules", cost = "dà all'abilità un cooldown" },
	["Zarokh's Refrain"] = { ask = "ownRules", cost = "dà all'abilità un cooldown" },
	["Zarokh's Revolt"] = { ask = "ownRules", cost = "dà all'abilità un cooldown" },
	["Echoing Cry"] = { ask = "moving", cost = "parte solo dopo aver percorso un tratto" },
	["Inexorable Critical"] = { ask = "crits", cost = "fa salire la possibilità di critico col tempo" },
	["Avowed Inexorable Critical"] = { ask = "crits", cost = "fa salire la possibilità di critico e scendere il danno dei critici" },
	["Pinpoint Critical"] = { ask = "crits" }, ["Supercritical"] = { ask = "crits" }, ["Overextend"] = { ask = "crits", cost = "ogni critico ti lascia intontito per un attimo" },
	["Blazing Critical"] = { ask = "crits" }, ["Mana Flare"] = { ask = "crits", cost = "ogni critico consuma il mana" }, ["Volatility"] = { ask = "crits" },
	["Charge Inhibitor"] = { ask = "sometimes", cost = "serve una carica addosso, che il gruppo non può più consumare" },
	["Ferocity"] = { ask = "sometimes", cost = "consuma una Frenzy Charge a ogni uso: senza cariche non dà niente" },
	["Ngamahu's Fire"] = { ask = "sometimes", cost = "consuma un'Endurance Charge a ogni uso" },
	["Alignment"] = { ask = "sometimes", cost = "vale solo quando tiri nella direzione indicata" },
	["Perfection"] = { ask = "often", cost = "il bonus dipende dal tempismo: se sbagli lo perdi" },
	["Tasalio's Rhythm"] = { ask = "often", cost = "il bonus dipende dal tempismo" },
	["Window of Opportunity"] = { ask = "often", cost = "il bonus arriva solo rilasciando al momento giusto" },
	["Ambrosia"] = { ask = "sometimes", cost = "consuma le cariche della Mana Flask a ogni uso: finiscono in fretta" },
	["Concoct"] = { ask = "sometimes", cost = "consuma le cariche della Life Flask a ogni uso" },
	["Rageforged"] = { ask = "sometimes", cost = "spende Rage: senza Rage non dà niente" },
	["Relentless Rage"] = { ask = "sometimes", cost = "serve spendere Rage con altre abilità" },
	["Profanity"] = { ask = "sometimes", cost = "consuma un cadavere a ogni uso: contro i boss non ce ne sono" },
	["Pervasive Profanity"] = { ask = "sometimes", cost = "consuma un cadavere a ogni uso: contro i boss non ce ne sono" },
	["Zenith"] = { ask = "often", cost = "vale solo sopra il 90% del mana" },
	["Clash"] = { ask = "sometimes", cost = "vale solo se hai meno vita in percentuale del nemico, altrimenti toglie danno" },
	["Defy"] = { ask = "sometimes", cost = "vale solo quando sei circondato" },
	["Retaliate"] = { ask = "sometimes", cost = "vale solo mentre stai per essere stordito" },
	["Pursuit"] = { ask = "sometimes", cost = "serve aver colpito con un proiettile negli ultimi otto secondi" },
	["Rising Tempest"] = { ask = "sometimes", cost = "sale solo alternando abilità di elementi diversi" },
	["Varashta's Blessing"] = { ask = "minions", cost = "serve usare di continuo abilità Command diverse" },
	["Minion Pact"] = { ask = "minions", cost = "toglie vita a un minion a ogni uso" },
	["Fresh Clip"] = { ask = "often", cost = "vale solo subito dopo aver ricaricato" }, ["Rapid Clip"] = { ask = "often", cost = "vale solo subito dopo aver ricaricato" },
	["Burgeon"] = { ask = "often", cost = "il danno sale solo continuando a canalizzare" }, ["Overchannel"] = { ask = "often", cost = "il danno arriva solo dopo aver canalizzato a lungo" },
	["Salvo"] = { ask = "often", cost = "i colpi in più si caricano col tempo: usandola di continuo ne hai pochi" },
	["Unleash"] = { ask = "often", cost = "le ripetizioni si caricano col tempo: usandola di continuo ne hai poche" },
	["Expand"] = { ask = "often", cost = "l'area si carica col tempo" },
	["Biting Frost"] = { ask = "sometimes", cost = "vale solo sui nemici congelati, e consuma il congelamento" },
	["Uhtred's Augury"] = { ask = "ownRules", cost = "funziona solo con esattamente altri due support: ne perdi il resto" },
	["Uhtred's Omen"] = { ask = "ownRules", cost = "funziona solo con un altro support: perdi tutti gli altri" },
	["Uhtred's Exodus"] = { ask = "ownRules", cost = "funziona solo senza altri support: perdi tutti quelli che hai" },
	["Atziri's Impatience"] = { ask = "sometimes", cost = "ogni uso ti toglie un quarto di vita, mana ed Energy Shield" },
	["Derange"] = { ask = "shield", cost = "ogni uso si paga anche in Energy Shield: senza averne, l'abilità non parte" },
	["Kurgal's Leash"] = { ask = "often", cost = "vale 15 secondi dopo ogni ordine dato ai minion" },
	["Rigwald's Ferocity"] = { cost = "col primo set di armi sei più veloce ma fai meno danno, col secondo il contrario" },
	["Fire Attunement"] = { cost = "metà del danno di freddo e fulmine" }, ["Cold Attunement"] = { cost = "metà del danno di fuoco e fulmine" }, ["Lightning Attunement"] = { cost = "metà del danno di fuoco e freddo" },
	["Elemental Confluence"] = { cost = "i colpi non lasciano più Ignite, Chill, Freeze o Shock" },
	["Feeding Frenzy"] = { cost = "i minion prendono più danno" }, ["Swift Affliction"] = { cost = "dura meno: va riapplicata più spesso" },
	["Execute"] = { finish = true, cost = "conta quando il nemico è a vita bassa, l'ultimo terzo" },
	["Concentrated Area"] = { cost = "area più piccola: prendi meno nemici per volta" },
	["Deliberation"] = { cost = "mentre usi l'abilità ti muovi più piano" },
	["Elemental Focus"] = { cost = "i colpi non lasciano più Ignite, Chill, Freeze o Shock" },
	["Immolate"] = { cost = "vale sui nemici in fiamme, ma l'abilità non può più incendiarli lei" },
	["Controlled Destruction"] = { cost = "l'abilità non fa più critici" },
	["Searing Flame"] = { cost = "più danno agli Ignite, meno al colpo" },
	["Scouring Flame"] = { cost = "costa Runic Ward a ogni uso" },
	["Extraction"] = { cost = "ti toglie vita a ogni uso" }, ["Atalui's Bloodletting"] = { cost = "parte del costo si paga in vita" },
	["Heavy Projectiles"] = { cost = "proiettili più lenti" },
	["Multishot"] = { cost = "meno danno e attacchi più lenti" }, ["Hyrri's Draw"] = { cost = "attacchi e proiettili più lenti" },
	["Heavy Swing"] = { cost = "attacchi più lenti" }, ["Considered Casting"] = { cost = "lanci più lenti" },
	["Frantic Rapid Attacks"] = { cost = "meno danno per colpo" },
	["Brutality"] = { cost = "l'abilità fa solo danno fisico" }, ["Pure Brutality"] = { cost = "l'abilità fa solo danno fisico" },
} or {
	["Momentum"] = { ask = "still", cost = "sale colpendo da fermo e si azzera appena ti muovi" },
	["Intensify"] = { ask = "still", cost = "sale lanciando da fermo: se ti muovi si perde. Fino a quel momento l'area è più piccola" },
	["Pinpoint"] = { ask = "still", cost = "sale lanciando da fermo, e ogni punto toglie un proiettile" },
	["Overloaded Intensity"] = { ask = "sometimes", cost = "serve accumulare e perdere Intensity di continuo" },
	["Close Combat"] = { ask = "close", cost = "vale solo addosso al nemico" },
	["Point Blank"] = { ask = "often", cost = "vale da vicino: più il proiettile vola, meno danno fa" },
	["Unleash"] = { ask = "often", cost = "le ripetizioni si caricano col tempo: usandola di continuo ne hai poche" },
	["Greater Unleash"] = { ask = "often", cost = "le ripetizioni si caricano col tempo: usandola di continuo ne hai poche" },
	["Focused Channelling"] = { ask = "often", cost = "il danno sale solo continuando a canalizzare" },
	["Gluttony"] = { ask = "sometimes", cost = "vale pochi secondi ogni dieci lanci" },
	["Fist of War"] = { ask = "often", cost = "potenzia un colpo ogni tanto, non tutti" },
	["Damage on Full Life"] = { ask = "sometimes", cost = "vale solo finché non hai preso danno" },
	["Bloodthirst"] = { ask = "sometimes", cost = "vale quasi tutto a vita bassa" },
	["Bloodlust"] = { ask = "sometimes", cost = "vale solo sui nemici che sanguinano, e l'abilità non può più causarlo" },
	["Overexertion"] = { ask = "sometimes", cost = "vale solo sui colpi potenziati da un Warcry" },
	["Trauma"] = { ask = "sometimes", cost = "a ogni colpo ti fai male da solo: serve una build fatta per questo" },
	["Inspiration"] = { ask = "spending", cost = "il bonus si azzera ogni tanto e va riaccumulato" },
	["Innervate"] = { ask = "sometimes", cost = "una parte vale solo dopo aver ucciso un nemico con Shock" }, ["Exemplar"] = { ask = "sometimes", cost = "vale solo se anche tu fai critici con un attacco" },
	["Controlled Blaze"] = { ask = "often", cost = "sale incendiando tanti nemici di fila: contro un boss da solo rende meno" }, ["Invert the Rules"] = { cost = "vale su quattro colpi su dieci, a caso" },
	["Archmage"] = { cost = "ogni uso costa il 5% del mana massimo" }, ["Frostmage"] = { cost = "ogni uso costa il 5% del mana riservato" }, ["Trinity"] = { cost = "serve fare danno di elementi diversi" },
	["Constriction"] = { ask = "ownRules", cost = "funziona solo senza altri support: perdi tutti quelli che hai" },
	["Ballista Totem"] = { ask = "ownRules", cost = "l'abilità la usa una ballista e non più tu: è un'altra build" }, ["Focused Ballista"] = { cost = "le ballista sparano solo quando spari anche tu" },
	["Spell Totem"] = { ask = "ownRules", cost = "l'abilità la usa un totem e non più tu: è un'altra build" }, ["Earthbreaker"] = { ask = "ownRules", cost = "l'abilità la usa un totem e non più tu: è un'altra build" },
	["Trap"] = { ask = "ownRules", cost = "l'abilità diventa una trappola: è un'altra build" }, ["Cluster Traps"] = { ask = "ownRules", cost = "l'abilità diventa una trappola: è un'altra build" },
	["High-Impact Mine"] = { ask = "ownRules", cost = "l'abilità diventa una mina da far esplodere: è un'altra build" }, ["Blastchain Mine"] = { ask = "ownRules", cost = "l'abilità diventa una mina da far esplodere: è un'altra build" }, ["Locus Mine"] = { ask = "ownRules", cost = "l'abilità diventa una mina da far esplodere: è un'altra build" },
	["Arrow Nova"] = { cost = "le frecce partono da dove cade la prima: conta dove miri" },
	["Barrage"] = { cost = "i proiettili partono uno dopo l'altro: più danno su un nemico, meno sui gruppi" }, ["Barrage Support"] = { cost = "i proiettili partono uno dopo l'altro: più danno su un nemico, meno sui gruppi" },
	["Multistrike"] = { own = true, cost = "ti tiene fermo per tutte le ripetizioni" }, ["Greater Multistrike"] = { own = true, cost = "ti tiene fermo per tutte le ripetizioni" },
	["Spell Echo"] = { own = true, cost = "ti tiene fermo per la ripetizione" }, ["Greater Spell Echo"] = { own = true, cost = "ti tiene fermo per le ripetizioni" },
	["Concentrated Effect"] = { cost = "area più piccola: prendi meno nemici per volta" },
	["Slower Projectiles"] = { cost = "proiettili più lenti" }, ["Vicious Projectiles"] = { cost = "attacchi più lenti" },
	["Pulverise"] = { cost = "attacchi più lenti" }, ["Melee Physical Damage"] = { cost = "attacchi più lenti" },
	["Controlled Destruction"] = { cost = "l'abilità non fa quasi più critici" },
	["Elemental Focus"] = { cost = "i colpi non lasciano più Ignite, Chill, Freeze o Shock" },
	["Deadly Ailments"] = { cost = "i colpi non fanno quasi più danno: conta solo ciò che lasciano addosso" },
	["Swift Affliction"] = { cost = "dura meno: va riapplicata più spesso" }, ["Less Duration"] = { cost = "dura molto meno" }, ["Sadism"] = { cost = "il danno nel tempo dura molto meno" },
	["Immolate"] = { cost = "vale solo sui nemici in fiamme" }, ["Hypothermia"] = { cost = "vale solo sui nemici con Chill" },
	["Arcane Surge"] = { ask = "spending", cost = "il bonus arriva dopo aver speso abbastanza mana" }, ["Energy Leech"] = { cost = "una parte vale solo con l'Energy Shield pieno" },
	["Lifetap"] = { ask = "spending", cost = "l'abilità si paga in vita, e il bonus arriva dopo averne spesa abbastanza" }, ["Sacrifice"] = { cost = "ogni lancio ti toglie un quinto della vita che hai" },
	["Minion Damage"] = { cost = "i minion hanno meno vita" }, ["Infernal Legion"] = { cost = "i minion bruciano e muoiono da soli" },
	["Meat Shield"] = { cost = "vale contro i nemici vicini a te" }, ["Predator"] = { cost = "vale soprattutto sul nemico che indichi ai minion" },
	["Brutality"] = { cost = "l'abilità fa solo danno fisico" }, ["Void Manipulation"] = { cost = "l'abilità non fa danno elementale" },
}
-- Supports worth having for what they do and not for their damage: `when` says for which builds.
local function hitsWith(kind) return function(p) return p.hits and p.hits[kind] or false end end
local USEFUL = isPoe2 and {
	{ name = "Magnified Area", when = function(p) return p.area or p.wide end, good = "area più grande: ogni colpo prende più nemici e le aree si sovrappongono di più" },
	{ name = "Overabundance", when = function() return true end, good = "alza il limite di quante ne puoi avere insieme sul campo" },
	{ name = "Fire Exposure", when = hitsWith("Fire"), good = "quando incendi un nemico gli abbassa la resistenza al fuoco" },
	{ name = "Lightning Exposure", when = hitsWith("Lightning"), good = "quando fulmini un nemico gli abbassa la resistenza al fulmine" },
	{ name = "Cold Exposure", when = hitsWith("Cold"), good = "quando congeli un nemico gli abbassa la resistenza al freddo" },
	{ name = "Fiery Death", when = hitsWith("Fire"), good = "i nemici che incendi possono esplodere quando muoiono: pulisce i gruppi" },
	{ name = "Wildfire", when = hitsWith("Fire"), good = "gli Ignite passano ai nemici vicini" },
	{ name = "Ignite", when = hitsWith("Fire"), good = "incendi più spesso, e chi brucia fa partire gli altri effetti legati all'Ignite" },
	{ name = "Shock", when = hitsWith("Lightning"), good = "applichi Shock più spesso: il nemico prende più danno da tutto" },
	{ name = "Freeze", when = hitsWith("Cold"), good = "congeli prima: nemici fermi e più sicurezza" },
	{ name = "Culling Strike", when = function(p) return not p.spell end, good = "uccide subito rari e boss sotto una soglia di vita" },
	{ name = "Chain", when = function(p) return p.projectile and not p.ground end, good = "i proiettili rimbalzano su altri nemici" },
	{ name = "Fork", when = function(p) return p.projectile and not p.ground end, good = "i proiettili si dividono: più nemici presi" },
	{ name = "Pierce", when = function(p) return p.projectile and not p.ground end, good = "i proiettili attraversano i nemici" },
	{ name = "Multishot", when = function(p) return p.projectile end, good = "più proiettili per colpo: copri più spazio" },
	{ name = "Mobility", when = function(p) return p.style ~= "melee" end, good = "ti muovi più veloce mentre usi l'abilità" },
	{ name = "Prolonged Duration", when = function() return true end, good = "ciò che lasci a terra dura di più" },
	{ name = "Cloud Of Vipers", when = function() return true end, good = "le nuvole di gas rallentano e feriscono chi ci sta dentro" },
	{ name = "Cooldown Recovery", when = function(p) return p.cooldown end, good = "l'abilità torna pronta prima" },
	{ name = "Efficiency", when = function(p) return p.thirsty end, good = "costa meno mana: oggi ne spendi più di quanto ne recuperi" },
	{ name = "Lifetap", when = function(p) return p.thirsty end, good = "paghi in vita e non più in mana: oggi ne spendi più di quanto ne recuperi" },
} or {
	{ name = "Increased Area of Effect", when = function(p) return p.area or p.wide end, good = "area più grande: ogni colpo prende più nemici" },
	{ name = "Culling Strike", when = function(p) return not p.minion and not p.dot end, good = "uccide subito chi scende sotto il 10% della vita, boss compresi" },
	{ name = "Melee Splash", when = function(p) return p.melee and not p.area end, good = "il colpo prende anche chi sta intorno" },
	{ name = "Ancestral Call", when = function(p) return p.melee and not p.area end, good = "colpisci altri due nemici vicini" },
	{ name = "Chain", when = function(p) return p.projectile and not p.ground end, good = "i proiettili rimbalzano su altri nemici" },
	{ name = "Fork", when = function(p) return p.projectile and not p.ground end, good = "i proiettili si dividono: più nemici presi" },
	{ name = "Pierce", when = function(p) return p.projectile and not p.ground end, good = "i proiettili attraversano i nemici" },
	{ name = "Greater Multiple Projectiles", when = function(p) return p.projectile end, good = "più proiettili per colpo: copri più spazio" },
	{ name = "Volley", when = function(p) return p.projectile end, good = "i proiettili partono anche ai tuoi lati: copri più spazio" },
	{ name = "Blind", when = function(p) return p.hits end, good = "i nemici accecati ti mancano più spesso" },
	{ name = "Elemental Proliferation", when = function(p) return p.hits and (p.hits.Fire or p.hits.Cold or p.hits.Lightning) end, good = "Ignite, Freeze e Shock passano ai nemici vicini" },
	{ name = "Life Leech", when = function(p) return p.hits end, good = "recuperi vita mentre fai danno" },
	{ name = "Inspiration", when = function(p) return p.thirsty end, good = "costa molto meno mana: oggi ne spendi più di quanto ne recuperi" },
	{ name = "Lifetap", when = function(p) return p.thirsty end, good = "paghi in vita e non più in mana: oggi ne spendi più di quanto ne recuperi" },
}
-- the family of a support: of two in the same one, only one counts
local function plainName(name) return isPoe2 and (name:gsub(" [IVX]+$", "")) or (name:gsub("^Awakened ", "")) end
-- how much of what Path of Building sees in a support is there for this build (0-1), and what it costs to use it
local function senseOf(name)
	local known = SENSE[plainName(name)] or {}
	-- `own`: a nuisance for whoever uses the skill, not for minions
	if known.own and plan and plan.minion then return 1, {} end
	local share = known.ask and plan and ASK[known.ask](plan) or 1
	return share, known
end

-- What a gem does at its level, in the words of the game: { parts = { { name, damage, lines } }, cost, reserves, cooldown }
local function gemText(gem)
	local effect = gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect or data.skills[gem.skillId]
	if not effect then return nil end
	local shown = gem.displayEffect or gem
	local at = effect.levels and (effect.levels[shown.level] or effect.levels[gem.level] or effect.levels[1]) or {}
	local out = { parts = {}, level = shown.level ~= gem.level and shown.level or nil, cooldown = at.cooldown, multiplier = effect.support and at.manaMultiplier or nil,
		reserves = at.spiritReservationFlat and at.spiritReservationFlat .. " Spirit" or at.spiritReservationPercent and at.spiritReservationPercent .. "% Spirit" or nil }
	for _, r in ipairs(data.costs or {}) do
		if at.cost and at.cost[r.Resource] then out.cost = (out.cost and out.cost .. ", " or "") .. strip((r.ResourceString:gsub("{0}", string.format("%g", math.floor(at.cost[r.Resource] / r.Divisor * 100 + 0.5) / 100)))) end
	end
	for i, set in ipairs(isPoe2 and effect.statSets or { effect }) do
		local ok, lines = pcall(function()
			local stats = isPoe2 and calcLib.buildSkillInstanceStats(shown, effect, set, false) or calcLib.buildSkillInstanceStats(shown, effect)
			return (data.describeStats(stats, set.statDescriptionScope))
		end)
		local list, row = {}, isPoe2 and set.levels and (set.levels[shown.level] or set.levels[1]) or at
		for _, l in ipairs(ok and lines or {}) do for x in l:gmatch("[^\n]+") do t_insert(list, strip(x)) end end
		local damage = row and row.baseMultiplier or i == 1 and at.baseMultiplier or nil
		if #list > 0 or damage then t_insert(out.parts, { name = isPoe2 and set.label ~= "" and strip(set.label) or nil, damage = damage and damage * 100 or nil, lines = list }) end
	end
	return out
end

---------------------------------------------------------------- requests

local commands = {}
local function answer(t)
	io.stdout:write(json.encode(t), "\n")
	io.stdout:flush()
end

-- bases by the name shown in game; PoE 2 keys them by internal id, and some share a name
local bases = {}
for key, b in pairs(data.itemBases) do
	local name = isPoe2 and b.name or key
	local base = isPoe2 and data.getItemBase(name) or b
	-- PoB also lists placeholders such as "Ring"; runeforged bases are made from a finished item, they do not drop
	if not base.hidden and not (base.tags and base.tags.runeforged) and not name:find("^Runeforged ") and name ~= base.type and not name:find("%[") then bases[name] = base end
end

local function treeVersion() return (build.spec.treeVersion:gsub("_%a.*$", "")) end

-- points spent, counted as Path of Building does: campaign rewards are free, a weapon set point pays for a node in each set
local function spent(spec)
	local used, _, _, _, w1, w2, w3 = spec:CountAllocNodes()
	return w1 and used - (w1 + w2 + w3 - m_max(w1, w2, w3)) or used
end
-- What an active skill is there for, in one word that the page puts into a sentence.
local function roleOf(e, main, blast)
	if main then return "main" end
	if blast then return "detonator" end
	if skillIs(e, "AppliesCurse") then return "curse" end
	if skillIs(e, "Travel") or skillIs(e, "Blink") or skillIs(e, "DodgeReplacement") then return "move" end
	if skillIs(e, "Meta") then return "meta" end
	if skillIs(e, "CreatesMinion") then return "minion" end
	if skillIs(e, "Guard") then return "guard" end
	if skillIs(e, "Warcry") or skillIs(e, "EmpowersOtherSkill") then return "warcry" end
	if skillIs(e, "HasReservation") or skillIs(e, "Aura") or skillIs(e, "Herald") or skillIs(e, "Buff") then return "buff" end
	return "other"
end

local function summary(q)
	runCallback("OnFrame")
	local _, before = calculator()
	local o = build.calcsTab.mainOutput
	spiritAllowed = before.LackSpirit
	local stats = {}
	for _, s in ipairs(build.displayStats) do
		if s.stat and s.label and not s.hideStat then
			local v = o[s.stat]
			if v and s.childStat then v = v[s.childStat] end
			local skill = build.calcsTab.mainEnv.player.mainSkill
			local flags = skill and skill.skillFlags or {}
			local ok, shown = pcall(function()
				return type(v) == "number" and v ~= 0 and (not s.flag or flags[s.flag]) and (not s.notFlag or not flags[s.notFlag]) and (not s.condFunc or s.condFunc(v, o))
			end)
			if ok and shown then
				t_insert(stats, { label = strip(s.label), value = v == huge and "inf" or (s.pc or s.mod) and v * 100 - (s.mod and 100 or 0) or v, percent = (s.fmt or ""):find("%%%%") ~= nil })
			end
		end
	end
	local slots = {}
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		if arms.spare(slot.slotName) then
			local item = build.itemsTab.items[slot.selItemId]
			t_insert(slots, { slot = slot.slotName, label = slot.slotName, item = item and describeItem(item) or nil, other = true })
		elseif slotShown(slot) then
			local item = build.itemsTab.items[slot.selItemId]
			if item or not (slot.slotName:find("Socket") or slot.nodeId) then
				t_insert(slots, { slot = slot.slotName, label = slot.nodeId and ("Gioiello " .. slot.nodeId) or slot.slotName, item = item and describeItem(item) or nil })
			elseif slot.nodeId then
				t_insert(slots, { slot = slot.slotName, label = "Gioiello " .. slot.nodeId })
			end
		end
	end
	local groups, blasts, spirit = {}, {}, {}
	for _, a in ipairs(build.calcsTab.mainEnv.player.activeSkillList or {}) do
		local gem, cost = a.activeEffect.srcInstance, num(a.skillData.SpiritReservedBase)
		if gem and cost > 0 then spirit[gem] = m_max(spirit[gem] or 0, cost) end
	end
	for _, n in ipairs(plan and plan.needs or {}) do for _, b in ipairs(n.by) do if b.skill and not b.idle then blasts[b.skill] = true end end end
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		local gems = {}
		for _, gem in ipairs(g.gemList) do
			if gem.nameSpec and gem.nameSpec ~= "" then
				local e = gem.gemData and gem.gemData.grantedEffect
				t_insert(gems, { name = gem.gemData and gem.gemData.name or gem.nameSpec, level = gem.level, quality = gem.quality, support = e and e.support or false, on = gem.enabled, spirit = spirit[gem], color = e and e.color, about = e and e.description and strip(e.description),
					text = q and q.cmd == "load" and gemText(gem) or nil, role = e and not e.support and roleOf(e, i == build.mainSocketGroup and plan and e.name == plan.skill, blasts[e.name]) or nil })
			end
		end
		-- the weapon set a group is kept to, when it is not free to be used with both
		local set = isPoe2 and (g.set1 == false or g.set2 == false) and build.skillsTab:GetSocketGroupWeaponSet(g) or nil
		if #gems > 0 then t_insert(groups, { index = i, slot = g.slot, on = g.enabled, source = g.source and g.source:match("^%a+"), gems = gems, set = set }) end
	end
	local skill = build.calcsTab.mainEnv.player.mainSkill
	local used = spent(build.spec)
	local passives = {}
	for id, n in pairs(build.spec.allocNodes) do
		if n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then
			t_insert(passives, { id = id, name = n.dn, kind = n.type, ascendancy = n.ascendancyName and true or nil, lines = (n.type == "Notable" or n.type == "Keystone") and n.sd or nil })
		end
	end
	return {
		class = build.spec.curClassName, ascendancy = build.spec.curAscendClassName, level = build.characterLevel, autoLevel = build.characterLevelAutoMode or nil,
		skill = skill and skill.activeEffect.grantedEffect.name, mainGroup = build.mainSocketGroup, fullDps = num(o.FullDPS) > 0,
		tree = treeVersion(), latestTree = latestTreeVersion, passives = used, points = build.characterLevel - 1 + (isPoe2 and 24 or 23) + num(o.ExtraPoints), nodes = passives,
		profile = before, stats = stats, slots = slots, groups = groups, plan = planView(), mainSet = isPoe2 and arms.main() or nil,
	}
end

local draft -- the tree being tried, see below
-- The trees of the build as they are written: what Path of Building leaves out when it reads them is only there.
-- And what the player has said about how the build is played.
local written, asked = {}, nil
local function treesIn(xml)
	local list = {}
	for at, tag in xml:gmatch("()(<Spec%s[^>]*>)") do
		local _, to = xml:find("</Spec>", at, true)
		t_insert(list, tag:sub(-2) == "/>" and tag or xml:sub(at, to))
	end
	return list
end
local function idsIn(tree)
	local ids = {}
	for id in ((tree or ""):match('^<Spec[^>]-%snodes="([^"]*)"') or ""):gmatch("%d+") do t_insert(ids, tonumber(id)) end
	return ids
end
-- which weapon set the points are for (PoE 2)
local function setsIn(tree)
	local sets = {}
	for set, list in (tree or ""):gmatch('<WeaponSet(%d)[^>]-%snodes="([^"]*)"') do for id in list:gmatch("%d+") do sets[tonumber(id)] = tonumber(set) end end
	return sets
end
-- Guides can have a gap, and a new league makes some: a node on the way is not taken, and Path of Building drops all those past it.
-- Gives how many of the nodes asked for are cut off like that, the node that brings back the most of them, and how many it does.
-- `barred` are nodes already found not to help.
local function gapIn(spec, wanted, sets, barred)
	local cut, count, best, most, tried = {}, 0, nil, 2, {}
	local function start(n) return n.type == "ClassStart" or n.type == "AscendClassStart" end
	for _, id in ipairs(wanted) do
		local n = spec.nodes[id]
		if n and not n.alloc and not start(n) and n.type ~= "Mastery" and not cut[id] then cut[id] = n; count = count + 1 end
	end
	for _, n in pairs(cut) do
		for _, way in ipairs(n.linked or {}) do
			if not tried[way.id] and not cut[way.id] and not way.alloc and not start(way) and way.type ~= "Mastery" and not (barred and barred[way.id]) then
				tried[way.id] = true
				-- points of a weapon set hold up only others of that set
				local joined, back, open, found = false, {}, { way }, 0
				for _, o in ipairs(way.linked) do if o.alloc and o.type ~= "Mastery" and (o.allocMode or 0) == 0 then joined = true end end
				while joined and #open > 0 do
					local from = table.remove(open)
					for _, o in ipairs(from.linked or {}) do
						if cut[o.id] and not back[o.id] and (not sets[from.id] or sets[from.id] == sets[o.id]) then back[o.id] = true; found = found + 1; t_insert(open, o) end
					end
				end
				if found > most or found == most and best and way.id < best.id then best, most = way, found end
			end
		end
	end
	return count, best, best and most or 0
end

do
-- An ascendancy node gives a skill "no base Reservation", and Path of Building makes it pay all the same.
local paid = {}
local function freeChosen()
	local free, changed = {}, false
	for _, n in pairs(build.spec.allocNodes) do
		local text = table.concat(n.sd or {}, "\n")
		if text:find("no base Reservation") then for name in text:gmatch("Grants Skill: ([^\n]+)") do free[strip(name)] = true end end
	end
	if not next(free) and not next(paid) then return end
	for _, s in pairs(data.skills) do
		if free[s.name] or paid[s] then
			paid[s] = paid[s] or {}
			for i, l in pairs(s.levels or {}) do
				if l.spiritReservationFlat then
					paid[s][i] = paid[s][i] or l.spiritReservationFlat
					local now = free[s.name] and 0 or paid[s][i]
					changed = changed or now ~= l.spiritReservationFlat
					l.spiritReservationFlat = now
				end
			end
		end
	end
	if changed then recalculate() end
end

function commands.load(q)
	current, original, draft = nil, nil, nil
	loadBuildFromXML(q.xml, "hub")
	if main.modes and __mainObject__.promptMsg then
		local m = strip(__mainObject__.promptMsg)
		__mainObject__.promptMsg = nil
		error("PoB non riesce a leggere questa build: " .. m)
	end
	build = main.modes["BUILD"]
	if q.group and build.skillsTab and build.skillsTab.socketGroupList[q.group] then build.mainSocketGroup = q.group; build.buildFlag = true end
	if not (build.calcsTab and build.calcsTab.mainOutput and build.spec) then error("build non valida") end
	current, asked, plan = true, q.plan, nil
	if isPoe2 then freeChosen() end
	if q.cmd ~= "study" then readPlan(asked) end
	written = treesIn(q.xml)
	local out = summary(q)
	local tree = written[build.treeTab.activeSpec]
	local cut, by, back = gapIn(build.spec, idsIn(tree), setsIn(tree))
	if by then out.cut = { nodes = cut, by = by.dn, back = back } end
	return out
end
end

-- The group of gems that hits hardest, for a set where nobody has said which is the main one.
function commands.strongest()
	local best, most = nil, -1
	plan = nil
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		local active = false
		for _, gem in ipairs(g.gemList) do local e = gem.enabled and gem.gemData and gem.gemData.grantedEffect; if e and not e.support then active = true end end
		if g.enabled and active then
			build.mainSocketGroup = i
			build.buildFlag = true
			runCallback("OnFrame")
			local _, p = calculator()
			if num(p.DPS) > most then best, most = i, num(p.DPS) end
		end
	end
	return { group = best or 1 }
end

-- a gem as it would be socketed
local function gemInstance(g)
	return { level = g.naturalMaxLevel or 20, quality = isPoe2 and 0 or 20, count = 1, enabled = true, enableGlobal1 = true, enableGlobal2 = true, gemId = g.id, nameSpec = g.name, skillId = g.grantedEffectId, gemData = g }
end

local function gemName(x) return x.gemData and x.gemData.name or x.nameSpec end
-- The gems of a group as asked: { { name, level, quality, on }, ... }. Those already there keep everything else about them.
local function rebuiltGems(group, wanted)
	local list, used = {}, {}
	for _, w in ipairs(wanted) do
		local gem
		for _, x in ipairs(group.gemList) do
			if not gem and not used[x] and gemName(x) == w.name then used[x] = true; gem = {}; for k, v in pairs(x) do gem[k] = v end end
		end
		if not gem then
			for _, g in pairs(data.gems) do if g.name == w.name and g.grantedEffect then gem = gemInstance(g) break end end
		end
		if not gem then error("gemma sconosciuta: " .. tostring(w.name)) end
		if w.level then gem.level = w.level end
		if w.quality then gem.quality = w.quality end
		if w.on ~= nil then gem.enabled = w.on end
		t_insert(list, gem)
	end
	return list
end
local function setGems(group, list)
	group.gemList = list
	build.skillsTab:ProcessSocketGroup(group)
end

-- PoE 2: travel nodes give an attribute of choice. Take the one the build lacks, otherwise Strength like Path of Building.
local function attributeFor(p) return p.LackDex > 0 and "Dexterity" or p.LackInt > 0 and "Intelligence" or "Strength" end
local performOnBuild -- see the draft of the tree below
-- Makes changes for good and returns the build as Path of Building saves it.
function commands.apply(q)
	local _, today = calculator()
	local wanted = attributeFor(today)
	for _, e in ipairs(q.items or {}) do
		local item, slot = e.raw and newItem(e.raw), build.itemsTab.slots[e.slot]
		if not slot or e.raw and not item then error("item o slot non valido") end
		if not item then slot:SetSelItemId(0) goto next end
		if item.title == "BiS" then item.title = "Obiettivo"; item:BuildAndParseRaw(); item:BuildModList() end
		if itemIn(e.slot) then carry(item, e.slot); item:BuildModList() end
		build.itemsTab:AddItem(item, true)
		slot:SetSelItemId(item.id)
		::next::
	end
	if q.anoint then
		local amulet = itemIn("Amulet")
		if not amulet then error("nella build non c'è un amuleto") end
		amulet.enchantModLines = {}
		t_insert(amulet.enchantModLines, { enchant = true, line = "Allocates " .. q.anoint })
		amulet:BuildAndParseRaw()
		amulet:BuildModList()
	end
	if q.gem then
		local group, g = build.skillsTab.socketGroupList[build.mainSocketGroup], nil
		for _, x in pairs(data.gems) do if x.name == q.gem.name and x.grantedEffect.support then g = x end end
		if not group or not g then error("gemma sconosciuta: " .. tostring(q.gem.name)) end
		local new = { level = g.naturalMaxLevel or 20, quality = isPoe2 and 0 or 20, count = 1, enabled = true, enableGlobal1 = true, enableGlobal2 = true, gemId = g.id, nameSpec = g.name, skillId = g.grantedEffectId }
		local at = #group.gemList + 1
		for i, x in ipairs(group.gemList) do if q.gem.replaces and x.gemData and x.gemData.name == q.gem.replaces then at = i end end
		group.gemList[at] = new
		build.skillsTab:ProcessSocketGroup(group)
	end
	for _, e in ipairs(q.groups or {}) do
		local group = build.skillsTab.socketGroupList[e.index]
		if not group then error("gruppo di gemme sconosciuto") end
		setGems(group, rebuiltGems(group, e.gems))
	end
	for _, e in ipairs(q.edits or {}) do if not performOnBuild(e, wanted) then error("una modifica dell'albero non è più possibile: riaprilo e riprova") end end
	for _, id in ipairs(type(q.dealloc) == "table" and q.dealloc or { q.dealloc }) do
		local node = build.spec.nodes[id]
		if not node or not node.alloc then error("nodo non preso") end
		build.spec:DeallocNode(node)
	end
	if q.alloc then
		local node = build.spec.nodes[q.alloc]
		if not node or node.alloc or not node.path then error("nodo non raggiungibile") end
		if isPoe2 then build.spec.attributeIndex = ({ Strength = 1, Dexterity = 2, Intelligence = 3 })[wanted] end
		build.spec:AllocNode(node)
	end
	build.itemsTab:PopulateSlots()
	recalculate()
	readPlan(asked)
	local after = summary()
	after.xml = build:SaveDB("code")
	return after
end

---------------------------------------------------------------- the tree, and a draft of it

local function drawn(n) return n.x and n.y and n.type and n.group and not n.isProxy and not n.isBlighted end
local function linesOf(sd) local out = {}; for _, l in ipairs(sd or {}) do t_insert(out, strip(l)) end; return out end
-- links between the main tree and an ascendancy or a class start are not drawn
local function linksOf(n, id, seen, links)
	for _, o in ipairs(n.linked or {}) do
		local a, b = m_min(id, o.id), m_max(id, o.id)
		if not seen[a .. "-" .. b] and o.x and n.ascendancyName == o.ascendancyName and n.type ~= "ClassStart" and o.type ~= "ClassStart" then
			seen[a .. "-" .. b] = true
			t_insert(links, { a, b })
		end
	end
end
local function place2d(id, n, t) return { id = id, x = m_floor(n.x + 0.5), y = m_floor(n.y + 0.5), type = n.type, name = t.dn or n.dn, lines = linesOf(t.sd), ascendancy = n.ascendancyName } end

-- nodes grown by cluster jewels are numbered from here on: they belong to a build, not to the tree
local GROWN = 65536
-- positions and links of the passive tree the build uses, to draw it
function commands.tree()
	local nodes, links, seen = {}, {}, {}
	for id, n in pairs(build.spec.nodes) do
		local t = build.spec.tree.nodes[id]
		if id < GROWN and t and drawn(n) then
			local d, options = place2d(id, n, t), {}
			if n.type == "Mastery" then
				d.lines = nil
				for _, e in ipairs(t.masteryEffects or {}) do t_insert(options, { value = e.effect, name = "", lines = linesOf(e.stats) }) end
			elseif t.isAttribute or t.isMultipleChoiceVariant then
				-- an option that another node has to unlock is offered by nobody but that build
				for _, o in ipairs(t.options) do if not o.unlockedBy then t_insert(options, { value = o.effectId or o.name or o.dn, name = o.name or o.dn, lines = linesOf(o.stats or o.sd) }) end end
			end
			if #options > 0 then d.options = options end
			d.weaponSet = t.isOnlyWeaponSet and true or nil
			t_insert(nodes, d)
			local near = {}
			for _, o in ipairs(n.linked or {}) do if o.id and o.id < GROWN then t_insert(near, o) end end
			linksOf({ linked = near, ascendancyName = n.ascendancyName, type = n.type }, id, seen, links)
		end
	end
	return { version = treeVersion(), nodes = nodes, links = links }
end

local function stateOf(spec)
	local s = spec:CreateUndoState()
	s.secondaryAscendClassId = spec.curSecondaryAscendClassId or 0
	return s
end
-- the state is copied, because the tree goes on changing the tables it is given
local function restore(spec, state)
	local s = {}
	for k, v in pairs(state) do s[k] = type(v) == "table" and copyTable(v, true) or v end
	spec:RestoreUndoState(s)
	if not isPoe2 then spec:BuildClusterJewelGraphs() end
end
local function refresh(spec) spec:BuildAllDependsAndPaths() end

local ATTRIBUTE_NODES = { Strength = true, Dexterity = true, Intelligence = true }
-- gives a node the choice it asks for: the effect of a mastery, the attribute of a travel node, the variant of an ascendancy node
local function choose(spec, node, value)
	if node.type == "Mastery" and node.masteryEffects then
		local effect
		for _, e in ipairs(node.masteryEffects) do if e.effect == value then effect = spec.tree.masteryEffects[value] end end
		if not effect then return false end
		for id, taken in pairs(spec.masterySelections) do if taken == value and id ~= node.id then return false end end
		node.sd, node.allMasteryOptions, node.reminderText = effect.sd, false, nil
		spec.tree:ProcessStats(node)
		spec.masterySelections[node.id] = value
		return true
	elseif node.isAttribute then
		local at = spec:GetAttributeIndexForNodeId(node.id, value)
		if at < 1 then return false end
		spec:SwitchAttributeNode(node.id, at)
		if spec.hashOverrides[node.id] then spec:ReplaceNode(node, spec.hashOverrides[node.id]) end
		return true
	elseif node.isMultipleChoiceVariant then return spec:SwitchVariantNode(node.id, value) end
	return false
end
-- Whose tree it is. Numbers alone can lie: Path of Building for PoE 2 has changed those of the classes, and which Bloodline it is
-- often gets lost. The nodes tell: those of an ascendancy, or else the first ones after the start.
local function whose(spec, wanted, class, ascendancy, second)
	local names, taken, sure = {}, {}, false
	for _, id in ipairs(wanted) do
		taken[id] = true
		local n = spec.nodes[id]
		if n and n.ascendancyName then names[n.ascendancyName] = true end
	end
	local function named(a) return a.id and names[a.id] or a.name and names[a.name] end
	for c, x in pairs(spec.tree.classes) do
		for i, a in pairs(x.classes) do if i ~= 0 and named(a) then class, ascendancy, sure = c, i, true end end
	end
	for i, a in pairs(spec.tree.alternate_ascendancies or {}) do if named(a) then second = i end end
	local function starts(c)
		local x = spec.tree.classes[c]
		for _, n in ipairs(x and spec.nodes[x.startNodeId].linked or {}) do if taken[n.id] then return true end end
	end
	if not sure and not starts(class) then
		if starts(spec.curClassId) then class = spec.curClassId
		else for c in pairs(spec.tree.classes) do if starts(c) then class, ascendancy = c, 0; break end end end
	end
	return class, ascendancy, second
end
-- A whole tree from elsewhere: the code in a link of the official site, or the <Spec> of another build. What this tree does not
-- have is left out: gives how many nodes, and how many of them grow on cluster jewels. False when it is a tree of something else.
local function import(spec, value, attribute)
	local wanted, state = {}, nil
	if value:find("^<Spec") then
		local xml = common.xml.ParseXML(value)
		if not xml or not xml[1] or not xml[1].attrib.nodes then return false end
		local has = xml[1].attrib
		for id in has.nodes:gmatch("%d+") do t_insert(wanted, tonumber(id)) end
		if isPoe2 and not has.classInternalId and has.treeVersion ~= spec.treeVersion then
			local class, ascendancy = whose(spec, wanted, tonumber(has.classId), tonumber(has.ascendClassId))
			if not spec.tree.classes[class] then return false end
			has.classInternalId, has.ascendClassId = tostring(spec.tree.classes[class].integerId), tostring(ascendancy)
		end
		-- read on the version of this tree, where it will be
		local other = new("PassiveSpec"):PassiveSpec(build, spec.treeVersion)
		if other:Load(xml[1], "hub") then return false end
		state = stateOf(other)
		state.classId, state.ascendClassId, state.secondaryAscendClassId = whose(spec, wanted, state.classId, state.ascendClassId, state.secondaryAscendClassId)
		-- what is past a gap was dropped with its choices
		for id, effect in (has.masteryEffects or ""):gmatch("{(%d+),(%d+)}") do state.masteryEffects[tonumber(id)] = tonumber(effect) end
		state.weaponSets = setsIn(value)
	else
		local b, at = common.base64.decode((value:gsub("-", "+"):gsub("_", "/"))), 4
		local function byte() at = at + 1; return b:byte(at) or error("link incompleto") end
		local function two() return byte() * 256 + byte() end
		local class, ascendancy = byte(), byte()
		state = { masteryEffects = {}, hashOverrides = {}, weaponSets = {}, treeVersion = spec.treeVersion }
		if b:byte(4) < 5 then -- before cluster jewels there was only the list
			byte()
			while at < #b do t_insert(wanted, two()) end
		else
			for _ = 1, byte() do t_insert(wanted, two()) end
			for _ = 1, byte() do t_insert(wanted, two() + GROWN) end
		end
		if at < #b then for _ = 1, byte() do local effect = two(); state.masteryEffects[two()] = effect end end
		state.classId, state.ascendClassId, state.secondaryAscendClassId = whose(spec, wanted, class, bit.band(ascendancy, 3), bit.rshift(bit.band(ascendancy, 12), 2))
		if not spec.tree.classes[state.classId] then return false end
		-- a link says nothing of tattoos, attributes and weapon sets: the nodes taken before keep theirs
		for _, id in ipairs(wanted) do
			local now = spec.allocNodes[id]
			if now then
				state.hashOverrides[id] = spec.hashOverrides[id]
				state.weaponSets[id] = now.allocMode and now.allocMode ~= 0 and now.allocMode or nil
			end
		end
	end
	state.hashList = {}
	for i, id in ipairs(wanted) do state.hashList[i] = id end
	for id in pairs(state.hashOverrides) do if not spec.nodes[id] then state.hashOverrides[id] = nil end end
	restore(spec, state)
	local joined, barred = {}, {}
	for _ = 1, 12 do
		local cut, by = gapIn(spec, wanted, state.weaponSets, barred)
		if not by then break end
		t_insert(state.hashList, by.id)
		restore(spec, state)
		local back = cut - gapIn(spec, wanted, state.weaponSets, barred)
		if back > 1 then t_insert(joined, { name = by.dn, nodes = back })
		else
			barred[by.id] = true
			table.remove(state.hashList)
			restore(spec, state)
		end
	end
	local lost, grown = 0, 0
	for _, id in ipairs(wanted) do
		local node = spec.allocNodes[id]
		if not node then
			lost = lost + 1
			if id >= GROWN then grown = grown + 1 end
		elseif node.isAttribute and not spec.hashOverrides[id] then choose(spec, node, attribute) end
	end
	refresh(spec)
	return #wanted > 0 and (lost - grown) * 2 < #wanted, lost, grown, joined
end
-- All the trees of the build on the newest version. Where a node on the way has changed, the one that takes its place is added:
-- Path of Building alone would drop all that comes after.
function commands.convert()
	local _, today = calculator()
	local tab, shown, before, here, other, gone = build.treeTab, build.treeTab.activeSpec, spent(build.spec), 0, 0, nil
	tab:ConvertAllToVersion(latestTreeVersion)
	if tab.activeSpec ~= shown then tab:SetActiveSpec(shown) end
	for i, spec in ipairs(tab.specList) do
		local _, by = gapIn(spec, idsIn(written[i]), setsIn(written[i]))
		if by then
			local _, lost, _, joined = import(spec, written[i], attributeFor(today))
			if i == shown then here, gone = #joined, lost else other = other + #joined end
		end
	end
	recalculate()
	readPlan(asked)
	local after = summary()
	after.lost = gone or before - after.passives
	after.added, after.addedElsewhere = here, other
	after.xml = build:SaveDB("code")
	return after
end
-- One change of the tree, done the way a click in Path of Building does it; false when it cannot be done.
-- { act = "take" | "drop" | "choose" | "ascend" | "second" | "clear" | "import", id, value, set, attribute }; `attribute` is for the travel nodes on the way
local function perform(spec, e, attribute)
	local node = e.id and spec.nodes[e.id]
	if e.act == "clear" then spec:ResetNodes(); refresh(spec); return true end
	if e.act == "import" then return import(spec, e.value, e.attribute or attribute) end
	if e.act == "ascend" then
		if not spec.curClass.classes[e.value] then return false end
		for _, n in pairs(spec.allocNodes) do
			if n.ascendancyName and n.type ~= "AscendClassStart" and n.ascendancyName ~= spec.curSecondaryAscendClassName then spec:DeallocSingleNode(n) end
		end
		spec:SelectAscendClass(e.value)
		return true
	end
	if e.act == "second" then
		if e.value ~= 0 and not (spec.tree.alternate_ascendancies or {})[e.value] then return false end
		for _, n in pairs(spec.allocNodes) do if n.ascendancyName and n.type ~= "AscendClassStart" and n.ascendancyName == spec.curSecondaryAscendClassName then spec:DeallocSingleNode(n) end end
		spec:SelectSecondaryAscendClass(e.value)
		return true
	end
	if not node or node.type == "ClassStart" or node.type == "AscendClassStart" then return false end
	if e.act == "choose" then
		if not node.alloc or not choose(spec, node, e.value) then return false end
		refresh(spec)
		return true
	elseif e.act == "drop" then
		if not node.alloc then return false end
		spec:DeallocNode(node)
		return not node.alloc
	elseif e.act == "take" then
		if node.alloc or not node.path or #node.path == 0 and #node.intuitiveLeapLikesAffecting == 0 then return false end
		if isPoe2 then
			spec.allocMode = e.set or 0
			if node.isOnlyWeaponSet and spec.allocMode == 0 then spec.allocMode = 1 end
			spec.attributeIndex = ({ Strength = 1, Dexterity = 2, Intelligence = 3 })[e.attribute or attribute]
		end
		if node.type == "Mastery" and node.masteryEffects and not choose(spec, node, e.value) then return false end
		spec:AllocNode(node)
		if node.alloc and e.value and node.type ~= "Mastery" and choose(spec, node, e.value) then refresh(spec) end
		return node.alloc and true or false
	end
	return false
end
function performOnBuild(e, attribute) return perform(build.spec, e, attribute) end
local function same(a, b) return a and b and a.act == b.act and a.id == b.id and a.value == b.value and a.attribute == b.attribute and (a.set or 0) == (b.set or 0) end

-- Brings the draft to where these changes lead. What the tree was before each one is kept: undoing, or trying something else, starts from there.
local function draftTo(edits, count, attribute)
	if not draft then
		local spec = new("PassiveSpec"):PassiveSpec(build, build.spec.treeVersion)
		spec.jewels = copyTable(build.spec.jewels, true)
		for name, id in pairs(original and original.slots or {}) do
			local slot = build.itemsTab.slots[name]
			if slot.nodeId then spec.jewels[slot.nodeId] = id end
		end
		draft = { spec = spec, jewels = spec.jewels, edits = {}, done = {}, lost = {}, joined = {}, states = { [0] = stateOf(build.spec) }, seen = {} }
	end
	local d, shared = draft, 0
	d.spec.jewels = d.jewels
	while shared < count and same(d.edits[shared + 1], edits[shared + 1]) and d.states[shared + 1] do shared = shared + 1 end
	if d.at ~= shared then restore(d.spec, d.states[shared]); d.at = shared end
	for i = shared + 1, count do
		if not same(d.edits[i], edits[i]) then for k = i, m_max(#d.edits, i) do d.edits[k], d.states[k], d.seen[k] = nil, nil, nil end end
		d.at = nil
		local ok, done, lost, grown, joined = pcall(perform, d.spec, edits[i], attribute)
		if not ok or not done then
			if not ok then io.stderr:write(tostring(done), "\n") end
			restore(d.spec, d.states[i - 1])
		end
		d.edits[i], d.done[i], d.states[i], d.seen[i], d.at = edits[i], ok and done or false, stateOf(d.spec), {}, i
		d.lost[i] = ok and done and num(lost) > 0 and { lost, grown } or nil
		d.joined[i] = ok and done and joined and #joined > 0 and joined or nil
	end
	return d
end

-- Points that passives and gear add: Path of Building only counts them for the build it shows, so nodes taken or given back are counted here.
local function granted(spec, name)
	local function of(tree) local n = 0; for _, x in pairs(tree.allocNodes) do if x.modList then n = n + x.modList:Sum("BASE", nil, name) end end; return n end
	return num(build.calcsTab.mainOutput[name]) - of(build.spec) + of(spec)
end
-- For the questions that can also be asked on the draft: the tree to look at, how to calculate on it, and what it gives as it is.
local function onDraft(q, calc, before)
	if not q.edits or #q.edits == 0 then return build.spec, calc, before end
	local spec = draftTo(q.edits, #q.edits, attributeFor(before)).spec
	spec.jewels = build.spec.jewels
	local function run(how) how = how or {}; how.spec = spec; return calc(how) end
	return spec, run, profile(run())
end
local function draftView(spec)
	local nodes, own, grown, links, seen = {}, {}, {}, {}, {}
	for id, n in pairs(spec.nodes) do
		local t = spec.tree.nodes[id]
		if id >= GROWN then
			if drawn(n) then t_insert(grown, place2d(id, n, n)); linksOf(n, id, seen, links) end
		elseif t and drawn(n) and (n.type ~= "Mastery" or n.alloc) then
			local differs = n.dn ~= t.dn or #(n.sd or {}) ~= #(t.sd or {})
			for i, l in ipairs(n.sd or {}) do if l ~= (t.sd or {})[i] then differs = true end end
			-- an attribute chosen for a node given back means nothing
			if differs and (n.alloc or not t.isAttribute) then
				own[tostring(id)] = { name = n.dn, lines = linesOf(n.sd), pick = spec.masterySelections[id] or t.isAttribute and ATTRIBUTE_NODES[n.dn] and n.dn or spec.hashOverrides[id] and spec.hashOverrides[id].variantEffectId or nil }
			end
		end
	end
	local sets
	for id, n in pairs(spec.allocNodes) do
		if n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then t_insert(nodes, id) end
		if n.allocMode and n.allocMode > 0 then sets = sets or {}; sets[tostring(id)] = n.allocMode end
	end
	local function named(list, skip) local out = {}; for id, c in pairs(list or {}) do if type(id) == "number" and c.name and id ~= skip then t_insert(out, { id = id, name = c.name }) end end; t_sort(out, function(a, b) return a.id < b.id end); return out end
	local used, ascendancy, second, _, w1, w2, w3 = spec:CountAllocNodes()
	local spent = used + ascendancy + (w1 and second or 0)
	if w1 then used = used - (w1 + w2 + w3 - m_max(w1, w2, w3)) else ascendancy = ascendancy - second end
	local grownLinks = {}
	for _, l in ipairs(links) do t_insert(grownLinks, l) end
	return {
		nodes = nodes, sets = sets, own = next(own) and own or nil, grown = #grown > 0 and { nodes = grown, links = grownLinks } or nil,
		spent = spent, used = used, points = build.characterLevel - 1 + (isPoe2 and 24 or 23) + granted(spec, "ExtraPoints"), ascendancyUsed = ascendancy, ascendancyPoints = 8, secondUsed = second,
		setUsed = w1 and { w1, w2 } or nil, setPoints = isPoe2 and (build.maxWeaponSets or 24) + granted(spec, "PassivePointsToWeaponSetPoints") or nil,
		class = spec.curClassName, start = spec.curClass.startNodeId, ascendancy = spec.curAscendClassId or 0, ascendancies = named(spec.curClass.classes, 0),
		second = spec.curSecondaryAscendClassId or 0, seconds = named(spec.tree.alternate_ascendancies, 0),
	}
end

-- The tree of the build after some changes: what it becomes, what all of them do together (total) and what the last one adds (step).
-- With `options`, only what the last change does with each of those values.
function commands.draft(q)
	local calc, before = calculator()
	local edits, count, attribute, context = q.edits or {}, #(q.edits or {}), attributeFor(before), ""
	for _, e in ipairs(q.wear or {}) do context = context .. e.slot .. e.raw end
	local function measure(n)
		local d = draftTo(edits, n, attribute)
		local r = d.seen[n] and d.seen[n][context]
		if not r then
			-- jewels follow what is worn for this question
			d.spec.jewels = build.spec.jewels
			r = profile(calc({ spec = d.spec }))
			d.seen[n] = d.seen[n] or {}
			d.seen[n][context] = r
		end
		return r, d
	end
	local start = count > 0 and measure(count - 1) or nil
	if q.options then
		local last, list = edits[count], {}
		for i, v in ipairs(q.options) do
			local e = {}
			for k, x in pairs(last) do e[k] = x end
			e.value = v
			edits[count] = e
			local r, d = measure(count)
			list[i] = d.done[count] and finish(start, change(start, r, q.weight)) or false
		end
		return { list = list }
	end
	local r, d = measure(count)
	local out, skipped = draftView(d.spec), {}
	for i = 1, count do if not d.done[i] then t_insert(skipped, i - 1) end end
	out.skipped = #skipped > 0 and skipped or nil
	out.joined = d.joined[count]
	if d.lost[count] then out.lost, out.lostGrown = unpack(d.lost[count]) end
	if count > 0 then
		out.total = finish(before, change(before, r, q.weight))
		out.step = finish(start, change(start, r, q.weight))
	end
	return out
end

-- a pasted item against everything it could replace
-- `against` takes the place of what is worn in the slot; an entry without text is what is worn there
function commands.compare(q)
	if q.against then
		local other = newItem(q.against)
		if not other then error("PoB non riconosce questo item") end
		if not fits(other, q.slot) then error("Uno dei due item non va in questo slot") end
		if owned(q.slot) then carry(other, q.slot); other:BuildModList() end
		place(q.slot, other)
	end
	local calc, before = calculator()
	local out = {}
	for i, entry in ipairs(q.items) do
		local item = entry.raw and newItem(entry.raw) or not entry.raw and owned(entry.slot) or nil
		if not item then
			out[i] = { error = "PoB non riconosce questo item" }
		else
			local r = { item = describeItem(item), slots = {} }
			for _, slot in ipairs(build.itemsTab.orderedSlots) do
				if (not entry.slot or entry.slot == slot.slotName) and (slotShown(slot) or entry.slot and arms.spare(entry.slot)) and fits(item, slot.slotName) then
					local old = build.itemsTab.items[slot.selItemId]
					local candidate = newItem(item:BuildRaw())
					local kept = old and carry(candidate, slot.slotName) or nil
					candidate:BuildModList()
					local d = testItem(calc, before, slot.slotName, candidate, q.weight or 0.5)
					d.slot, d.replaces, d.kept = slot.slotName, old and nameOf(old) or nil, kept
					d.strength, d.gaps = worth(d.p, q.weight or 0.5, STRENGTH) - worth(before, q.weight or 0.5, STRENGTH), gapsOf(d.p)
					if q.explain then
						d.gives = lineValues(calc, slot.slotName, candidate, d.p, q.weight or 0.5)
						d.loses = old and lineValues(calc, slot.slotName, old, before, q.weight or 0.5) or nil
					end
					t_insert(r.slots, finish(before, d))
				end
			end
			t_sort(r.slots, function(a, b) return a.score > b.score end)
			out[i] = r
		end
	end
	return { list = out }
end

local function obtainable(u)
	return not (u.source or ""):find("No longer obtainable") and not (u.league or ""):find("Race") and (u.requirements and u.requirements.level or 0) <= build.characterLevel
end

function commands.uniques(q)
	local calc, before = calculator()
	local out, tested, cur, without = {}, 0, owned(q.slot), profile(output(calc, q.slot, nil))
	for _, u in ordered(main.uniqueDB.list, true) do
		if u.base and obtainable(u) and fits(u, q.slot) then
			local item = u
			if q.slot == "Amulet" then item = newItem(u:BuildRaw()); carry(item, q.slot); item:BuildModList() end
			local ok, d = pcall(testItem, calc, before, q.slot, item, q.weight)
			if ok then
				tested = tested + 1
				d.unique = item
				d.takes, d.score = judge.takes(d.p, without), d.score - judge.toll(d.p, without, q.weight)
				if forOthers(u) then d.others, d.score = true, m_min(d.score, 0) end
				d.owned = cur and (cur.rarity == "UNIQUE" or cur.rarity == "RELIC") and cur.title == u.title or false
				t_insert(out, d)
			end
		end
	end
	t_sort(out, function(a, b) return a.score > b.score end)
	while #out > (q.limit or 12) do table.remove(out) end
	for _, d in ipairs(out) do
		d.item, d.raw = describeItem(d.unique), d.unique:BuildRaw()
		d.gives = lineValues(calc, q.slot, d.unique, d.p, q.weight)
		d.unique = nil
		finish(before, d)
	end
	local worn = itemIn(q.slot)
	return { list = out, tested = tested, loses = worn and lineValues(calc, q.slot, worn, before, q.weight) or nil }
end

---------------------------------------------------------------- what other players of the build use

-- the same modifier whatever its roll: "+(5-8) to Strength" and "+7 to Strength" are both "+# to Strength"
local function family(line) return (strip(line):gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#"):gsub("%d+%.?%d*", "#")) end

-- Path of Building cannot see everything: what most players of the same build wear is a hint worth some points.
-- `meta` = { n = builds seen, codes = those known piece by piece (of the others only the uniques are known), slots = { [slot] = { rare = share, uniques = { [name] = share }, mods = { [family] = share }, types = { [type] = share } } } }
local meta
local function metaSlot(slotName) return meta and meta.slots[slotName:find("^Weapon") and arms.role(slotName) or (slotName:gsub(" %d+$", ""))] end
-- In points like those of worth(). A unique that everybody wears says something the calculations may not see, so it
-- weighs the most; that others wear a rare, or none of them this unique, says little and must not hide a clear gain.
local HABIT, HABIT_RARE, ODD, HABIT_MOD = 18, 6, 4, 3
local heed = true -- off while a search follows the calculations alone
-- one build proves nothing: it takes several that agree to go against the figures
local function trust(n) return heed and meta and n / (n + 6) or 0 end
local function likesUnique(slotName, item)
	local m = metaSlot(slotName)
	if not m then return 0 end
	local share = m.uniques[item.title or ""] or 0
	return trust(meta.n) * (share > 0 and HABIT * share or -ODD)
end
local function likesRare(slotName) local m = metaSlot(slotName); return m and trust(meta.n) * HABIT_RARE * (m.rare or 0) or 0 end
local function likesType(slotName, kind) local m = metaSlot(slotName); return m and trust(meta.codes or meta.n) * HABIT * (m.types[kind] or 0) or 0 end
local function likesMod(slotName, mod)
	local m = metaSlot(slotName)
	if not m then return 0 end
	local least = 1
	for _, l in ipairs(mod) do least = m_min(least, m.mods[family(l)] or 0) end
	return trust(meta.codes or meta.n) * HABIT_MOD * least
end

---------------------------------------------------------------- rare items

local function blankText(name, ilvl, sockets)
	local base, implicits = bases[name], {}
	for line in (base.implicit or ""):gmatch("[^\n]+") do t_insert(implicits, "{range:0.5}" .. line) end
	local head = { "Rarity: RARE", "BiS", name, "Item Level: " .. ilvl }
	if base.weapon or base.armour then t_insert(head, "Quality: 20") end
	if sockets and sockets > 0 then
		t_insert(head, "Sockets:" .. (" S"):rep(sockets))
		for _ = 1, sockets do t_insert(head, "Rune: None") end
	end
	t_insert(head, "Implicits: " .. #implicits)
	for _, l in ipairs(implicits) do t_insert(head, l) end
	return table.concat(head, "\n")
end
-- PoE 2: sockets an item can have without a corruption
local function socketsOf(base) return isPoe2 and m_max((base.socketLimit or 0) - 2, 0) or 0 end

local SKIP = { Flask = true, Charm = true, Tincture = true }
-- PoE 2 has a class for each kind of shield; what holds for one holds for all of them
local SHIELDS = { Shield = true, ["Tower Shield"] = true, ["Crest Shield"] = true, Targe = true, Buckler = true }
local function alike(a, b) return a == b or SHIELDS[a] and SHIELDS[b] or false end
-- Bases for a slot, ordered by how the plain base fits the build. Without `want` the kind of weapon worn is kept;
-- `want` names the kind to use, or is false when any will do.
local function rankBases(calc, before, slotName, weight, cost, perKind, want)
	local cur, out, kinds = want == nil and owned(slotName) or nil, {}, {}
	for name, base in pairs(bases) do
		-- race rewards and bases that only exist as uniques
		local special = base.tags and (base.tags.demigods or base.tags.not_for_sale) and not (cur and cur.baseName == name)
		if (base.req and base.req.level or 0) <= build.characterLevel and not special and not SKIP[base.type] and (base.type ~= "Jewel" or not base.subType) then
			local ok, valid = pcall(function() return fits({ type = base.type, base = base, baseName = name, name = name, rarity = "RARE" }, slotName) end)
			if ok and valid then
				t_insert(out, { name = name, type = base.type, subType = base.subType, level = base.req and base.req.level or 0, armour = base.weapon ~= nil or base.armour ~= nil, score = -huge,
					-- skills and nodes ask for a kind of weapon: keep the one in use
					other = want and base.type ~= want or (base.weapon or slotName:find("^Weapon")) and cur and cur.base and not alike(cur.base.type, base.type) or false })
			end
		end
	end
	t_sort(out, function(a, b)
		if a.level ~= b.level then return a.level > b.level end
		return a.name < b.name
	end)
	for _, b in ipairs(out) do
		local kind = b.type .. "/" .. (b.subType or "")
		kinds[kind] = (kinds[kind] or 0) + 1
		-- lower weapons and armour of the same kind are only weaker
		if not b.armour or kinds[kind] <= (perKind or 4) then
			local ok, p = pcall(function() return profile(output(calc, slotName, newItem(blankText(b.name, 82, 0)))) end)
			if ok then b.score = worth(p, weight, cost) - worth(before, weight, cost) end
		end
		b.armour = nil
	end
	t_sort(out, function(a, b)
		if a.other ~= b.other then return b.other end
		if a.score ~= b.score then return a.score > b.score end
		if a.level ~= b.level then return a.level > b.level end
		return a.name < b.name
	end)
	return out
end

function commands.bases(q)
	local calc, before = calculator()
	local out, cur = rankBases(calc, before, q.slot, q.weight), owned(q.slot)
	for _, b in ipairs(out) do if b.score == -huge then b.score = nil end end
	return { list = out, current = cur and cur.baseName or nil }
end

-- modifiers that can appear on the item, grouped as series of tiers (best first)
local AFFIX = { Prefix = true, Suffix = true }
local ELDRITCH = { Helmet = true, ["Body Armour"] = true, Gloves = true, Boots = true }
local function modSeries(item, implicits)
	local byKey, list, rank = {}, {}, {}
	local function add(mod, id)
		local key = mod.type .. mod.group .. table.concat(mod.statOrder or {}, ",")
		if not byKey[key] then
			byKey[key] = { key = key, type = mod.type, group = AFFIX[mod.type] and mod.group or mod.type .. mod.group, mods = {} }
			t_insert(list, byKey[key])
		end
		t_insert(byKey[key].mods, mod)
		rank[mod] = mod.level * 100 + (AFFIX[mod.type] and 0 or tonumber(id:match("(%d+)$")) or 0)
	end
	for id, mod in ordered(item.affixes or {}, true) do
		local delve = mod.affix == "Subterranean" or mod.affix == "of the Underground" -- fossil-only
		if AFFIX[mod.type] and not delve and mod.level <= (item.itemLevel or 100) and item:GetModSpawnWeight(mod) > 0 then add(mod, id) end
	end
	-- PoE 1: implicits of the Searing Exarch and the Eater of Worlds, one each; those that ask for a certain enemy nearby are left out
	if implicits and not isPoe2 and ELDRITCH[item.type] then
		for id, mod in ordered(data.itemMods.Eldritch or {}, true) do
			if not mod[1]:find("Presence") and item:GetModSpawnWeight(mod) > 0 then add(mod, id) end
		end
	end
	for _, s in ipairs(list) do t_sort(s.mods, function(a, b) return rank[a] > rank[b] end) end
	return list
end
-- the best eldritch implicits cost far more than the ones just below
local function tierFor(s, tier) return m_min(AFFIX[s.type] and tier or tier + 1, #s.mods) end

-- the number the trade site gives to a modifier and its middle roll; nothing for those that carry two stats
local function tradeOf(mod)
	local hash, text
	for h, l in pairs(mod.tradeHashes or {}) do
		if hash then return nil end
		hash, text = h, strip(l[1])
	end
	if not hash or text:find("reduced") or text:find(" less ") then return nil end
	local sum, n = 0, 0
	for a, b in text:gmatch("%((%-?[%d%.]+)%-(%-?[%d%.]+)%)") do sum, n = sum + (a + b) / 2, n + 1 end
	if n == 0 then sum, n = tonumber(text:match("%d+%.?%d*")) or 0, 1 end
	return hash, sum / n
end

-- runes worth trying: the strongest of each kind among those allowed (by price)
local function runeSeries(item, allowed, useless)
	if not isPoe2 or (item.itemSocketCount or 0) == 0 then return {} end
	local best, list = {}, {}
	for _, r in ipairs(build.itemsTab:GetValidRunesForItem(item)) do
		if r.name ~= "None" and not r.isSocketBound and (r.req or 0) <= build.characterLevel and (not allowed or allowed[r.name]) then
			local text, known = {}, true
			for _, l in ipairs(r.lines) do
				if not l:find("^Bonded") then
					t_insert(text, l)
					-- a rune with a drawback PoB cannot read would look better than it is
					local mods, extra = modLib.parseMod(l)
					if not mods or extra then known = false end
				end
			end
			if not known then text = {} end
			local key = table.concat(text, " / "):gsub("%d+%.?%d*", "#")
			if #text > 0 and (not best[key] or (r.req or 0) > best[key].req) then best[key] = { type = "Rune", rune = r.name, text = text, req = r.req or 0, limit = r.limit } end
		end
	end
	for _, r in ordered(best) do
		r.key = item.type .. r.rune
		if not (useless and useless[r.key]) then t_insert(list, r) end
	end
	return list
end

local function withMods(template, picks)
	local item, n = newItem(template), 0
	for _, s in ipairs(picks) do if s.rune then n = n + 1; item.runes[n] = s.rune end end
	if n > 0 then item:UpdateRunes() end
	for _, s in ipairs(picks) do
		if s.mod then
			for _, line in ipairs(s.mod) do
				if AFFIX[s.type] then t_insert(item.explicitModLines, { line = line, range = 0.5 })
				else t_insert(item.implicitModLines, { line = line, range = 0.5, exarch = s.type == "Exarch" or nil, eater = s.type == "Eater" or nil }) end
			end
		end
	end
	item:BuildAndParseRaw()
	item:BuildModList()
	return item
end

-- Adds one modifier (or rune) at a time, always the one that helps the whole build most.
-- A gain measured earlier is an upper bound, since modifiers of the same kind add less and less:
-- only the first few of the list are measured again at each step.
local function fill(calc, slotName, template, pool, room, weight, cost)
	local function value(picks)
		local v = worth(profile(output(calc, slotName, withMods(template, picks))), weight, cost)
		for _, s in ipairs(picks) do v = v + (s.like or 0) end
		return v
	end
	local picks, used, count, tests = {}, {}, { Prefix = 0, Suffix = 0, Rune = 0, Exarch = 0, Eater = 0 }, 0
	local last = value(picks)
	for _, s in ipairs(pool) do
		local ok, v = pcall(value, { s })
		s.gain, s.round, tests = ok and v - last or -1, 0, tests + 1
		s.first = s.gain
	end
	local function byGain(a, b) return a.gain > b.gain end
	t_sort(pool, byGain)
	local ranking, n = {}, { Prefix = 0, Suffix = 0, Rune = 0, Exarch = 0, Eater = 0 }
	local kept = {}
	for _, s in ipairs(pool) do
		if AFFIX[s.type] then
			local hash, roll = tradeOf(s.mod)
			t_insert(ranking, { type = s.type, text = strip(table.concat(s.mod, " / ")), gain = s.gain, tier = s.tier, tiers = #s.mods, hash = hash, roll = roll, key = s.key })
		end
		if s.gain > 0 and n[s.type] < 14 then n[s.type] = n[s.type] + 1; t_insert(kept, s) end
	end
	pool = kept
	local function open(s)
		if s.rune then return count.Rune < room.Rune and (not s.limit or (used[s.rune] or 0) < s.limit) end
		return not used[s.group] and count[s.type] < (room[s.type] or 0) and (not AFFIX[s.type] or count.Prefix + count.Suffix < room.mods)
	end
	while true do
		local round, best, fresh = #picks, nil, 0
		t_sort(pool, byGain)
		for _, s in ipairs(pool) do
			if open(s) then
				if best and fresh >= 4 and s.gain <= best.gain then break end
				if s.round ~= round then
					local try = { unpack(picks) }
					t_insert(try, s)
					local ok, v = pcall(value, try)
					s.gain, s.round, tests = ok and v - last or -1, round, tests + 1
				end
				fresh = fresh + 1
				if s.gain > 0.05 and (not best or s.gain > best.gain) then best = s end
			end
		end
		if not best then break end
		t_insert(picks, best)
		last, count[best.type] = last + best.gain, count[best.type] + 1
		if best.rune then used[best.rune] = (used[best.rune] or 0) + 1 else used[best.group] = true end
		best.at = best.gain
	end
	return withMods(template, picks), picks, last, ranking, tests
end

local function describePicks(picks)
	local steps = {}
	for _, s in ipairs(picks) do
		if s.rune then t_insert(steps, { type = "Rune", affix = s.rune, lines = s.text, gain = s.at })
		else t_insert(steps, { type = s.type, affix = s.mod.affix, lines = { unpack(s.mod) }, tier = s.tier, tiers = #s.mods, level = s.mod.level, gain = s.at,
			key = s.type .. "|" .. s.group .. "|" .. table.concat(s.mod.statOrder or {}, ",") }) end
	end
	return steps
end

-- best rare on one base; tier 1 = top tiers, higher = cheaper item
local function bestRare(calc, slotName, baseName, q, cost)
	local base = bases[baseName]
	if not base then error("base sconosciuta: " .. tostring(baseName)) end
	local template = blankText(baseName, q.ilvl or 82, socketsOf(base))
	-- a search from the build alone (`fresh`) chooses implicits and anoint too, instead of copying today's
	local cur = not q.fresh and owned(slotName) or nil
	if cur and cur.type == base.type then
		local copy = newItem(template)
		carry(copy, slotName, true)
		if isPoe2 and copy.enchantModLines and #copy.enchantModLines > 0 or not isPoe2 then template = copy:BuildRaw() end
	end
	local blank = newItem(template)
	if not blank then error("base non valida") end
	local each = blank.type == "Jewel" and 2 or 3
	local pool = {}
	for _, s in ipairs(modSeries(blank, q.fresh and not q.noRunes)) do
		s.tier = tierFor(s, q.tier)
		s.mod, s.key = s.mods[s.tier], blank.type .. (base.subType or "") .. s.key
		s.like = likesMod(slotName, s.mod)
		if not (q.useless and q.useless[s.key]) and not (q.only and not q.only[s.key]) then t_insert(pool, s) end
	end
	if not q.noRunes then for _, r in ipairs(runeSeries(blank, q.runes, q.useless)) do t_insert(pool, r) end end
	local item, picks, value, ranking, tests = fill(calc, slotName, template, pool, { Prefix = each, Suffix = each, Rune = blank.itemSocketCount or 0, Exarch = 1, Eater = 1, mods = m_min(q.mods or 6, each * 2) }, q.weight, cost)
	if q.useless then for _, s in ipairs(pool) do if s.first <= 0.01 then q.useless[s.key] = true end end end
	return { item = item, picks = picks, value = value, ranking = ranking, tests = tests, blank = blank, template = template, each = each }
end

local function allowedRunes(list)
	if not list then return nil end
	local set = {}
	for _, n in ipairs(list) do set[n] = true end
	return set
end

-- what the chosen modifiers score one by one: the yardstick for a weighted search on the trade site
local function chosenGain(r)
	local sum = 0
	for _, s in ipairs(r.picks) do if AFFIX[s.type] then sum = sum + m_max(s.first or 0, 0) end end
	return sum
end

function commands.rare(q)
	local calc, before = calculator()
	q.runes = allowedRunes(q.runes)
	local r = bestRare(calc, q.slot, q.base, q)
	local d = testItem(calc, before, q.slot, r.item, q.weight)
	local top = {}
	for i = 1, m_min(#r.ranking, 15) do if r.ranking[i].gain > 0.05 then t_insert(top, r.ranking[i]) end end
	return { base = q.base, ilvl = q.ilvl, itemType = r.blank.type, subType = r.blank.base.subType, mods = describePicks(r.picks), valuable = top, chosen = chosenGain(r), result = finish(before, d), raw = r.item:BuildRaw(), tests = r.tests }
end

---------------------------------------------------------------- best set for the build

local GEAR = { "Body Armour", "Helmet", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Ring 3", "Belt" }

-- why a worn item should not be replaced: the build is built around it
local function reasonToKeep(slotName, item)
	if not item then return nil end
	if item.clusterJewel then return "gioiello a grappolo: cambia l'albero" end
	local jewel = item.jewelData
	if jewel and (jewel.intuitiveLeapLike or jewel.impossibleEscapeKeystone or jewel.impossibleEscapeKeystones or jewel.conqueredBy) then return "l'albero è costruito attorno a questo gioiello" end
	if item.rarity ~= "UNIQUE" and item.rarity ~= "RELIC" then return nil end
	-- any other unique has to earn its place like the rest: it is among those tried
	local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	if group and grants(item, group) then return "dà l'abilità principale" end
	local piece = plan and plan.pieces[slotName]
	if piece and piece.item == nameOf(item) then
		return piece.why == "ground" and string.format("%s, che fa esplodere %s: senza, la build non fa danno", piece.skill == piece.item and "lascia terreno in fiamme" or "con " .. piece.skill .. " lascia terreno in fiamme", plan.skill)
			or piece.why == "detonator" and string.format("%s fa esplodere %s: senza, la build non fa danno", piece.skill, plan.skill)
			or piece.why == "copies" and string.format("%s moltiplica i proiettili di %s: Path of Building non lo conta", piece.skill, plan.skill)
			or string.format("dà %s: quanto aiuta la build Path of Building non lo sa", piece.skill)
	end
	return nil
end

-- Pretends the resistances are there: what an item is worth apart from them.
-- `unwanted` names those that some unique in the set wants low.
local cover, unwanted = nil, {}
local function covered(on)
	local list = build.configTab.modList
	if on and not cover then
		cover = {}
		for _, e in ipairs(CAPPED) do
			if not unwanted[e] then for _, m in ipairs(modLib.parseMod("+300% to " .. e .. " Resistance")) do t_insert(cover, m); t_insert(list, m) end end
		end
	elseif not on and cover then
		for _ = 1, #cover do table.remove(list) end
		cover = nil
	end
end
local function findUnwanted(calc)
	unwanted = {}
	local list, plain = build.configTab.modList, dpsOf(calc())
	for _, e in ipairs(CAPPED) do
		local mods = modLib.parseMod("+150% to " .. e .. " Resistance")
		for _, m in ipairs(mods) do t_insert(list, m) end
		if dpsOf(calc()) < 0.95 * plain then unwanted[e] = true end
		for _ = 1, #mods do table.remove(list) end
	end
end
local FREE = { res = 0, chaos = 0.1, attr = 0, spirit = 1, mana = 0.5 }

-- A weapon worn for the skill it grants gives it from the other set just as well, and leaves the main skill to a weapon made
-- for it. Returns the slot it can go to, and the skills that need what is held there now: with them out of use the build changes
-- a little, and it is told. Not when the player keeps it where it is, when its skill has to stay on, or when the damage starts from there.
function arms.canMove(slotName, locks)
	local piece = isPoe2 and arms.main() < 3 and slotName == arms.hand(1) and plan and plan.pieces[slotName]
	if not piece or piece.why == "ground" then return nil end
	local to, off, item = arms.hand(1, arms.other()), arms.hand(2, arms.other()), itemIn(slotName)
	if locks[slotName] ~= nil or locks[to] or locks[off] or plan.pieces[to] or plan.pieces[off] then return nil end
	for _, s in ipairs(item.grantedSkills or {}) do
		local e = data.skills[s.skillId]
		if e and e.name == piece.skill and (s.triggered or skillIs(e, "HasReservation") or skillIs(e, "Persistent")) then return nil end
	end
	local lost = {}
	for _, g in ipairs(build.skillsTab.socketGroupList) do
		if g.enabled and g.source ~= "Default Attack" and build.skillsTab:GetSocketGroupWeaponSet(g) == arms.other() then
			for _, gem in ipairs(g.gemList) do
				local e = gem.enabled and (gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect)
				if e and not e.support and e.weaponTypes and next(e.weaponTypes) and not e.weaponTypes[item.base.type] then
					for _, n in ipairs(plan.needs) do for _, b in ipairs(n.by) do if b.skill == e.name then return nil end end end
					local kinds = {}
					for kind in ordered(e.weaponTypes) do t_insert(kinds, kind) end
					t_insert(lost, { skill = e.name, asks = kinds })
				end
			end
		end
	end
	return to, lost
end

-- Takes off everything a search is free to choose. Returns those slots, the ones that stay as they are and what was worn.
-- `moved` is a weapon that goes to the other set: { from, to, item, reason }.
local function clearSet(locks)
	local slots, kept, mine, names, moved = {}, {}, {}, { arms.hand(1), arms.hand(2), unpack(GEAR) }, nil
	for _, slot in ipairs(build.itemsTab.orderedSlots) do if slot.nodeId and slotShown(slot) then t_insert(names, slot.slotName) end end
	for _, name in ipairs(names) do
		local slot = build.itemsTab.slots[name]
		if slot and slotShown(slot) then
			local item = itemIn(name)
			mine[name] = item
			local why, keep = reasonToKeep(name, item), locks[name]
			if keep == nil then
				keep = why ~= nil
				local to, lost = nil, nil
				if keep and item then to, lost = arms.canMove(name, locks) end
				if to then keep, moved = false, { from = name, to = to, item = item, reason = why, lost = lost } end
			end
			if keep then t_insert(kept, { slot = name, reason = why or "bloccato da te", item = item and describeItem(item) or nil })
			else t_insert(slots, { name = name, kind = name:find("^Weapon") and arms.role(name) or name:gsub(" %d+$", "") }) end
		end
	end
	-- the other set is never searched: what it holds for a reason is told
	for n = 1, isPoe2 and not moved and 2 or 0 do
		local name = arms.hand(n, arms.other())
		local item = itemIn(name)
		local why = reasonToKeep(name, item)
		if why then t_insert(kept, { slot = name, reason = why, item = describeItem(item) }) end
	end
	for _, s in ipairs(slots) do place(s.name, nil) end
	return slots, kept, mine, moved
end

-- What the gems ask of the hands: the kinds of weapon every attack in use can be made with, and whether a shield is needed.
-- A skill that already does not work with today's weapon is there for another set and asks for nothing.
local function gemNeeds()
	local worn, off = owned(arms.hand(1)), owned(arms.hand(2))
	local sets, shield = {}, false
	for i, g in ipairs(build.skillsTab.socketGroupList) do
		if g.enabled and (not isPoe2 or build.skillsTab:GetSocketGroupWeaponSet(g) == arms.main()) then
			for _, gem in ipairs(g.gemList) do
				local e = gem.enabled and gem.gemData and gem.gemData.grantedEffect
				if e and not e.support then
					if e.weaponTypes and next(e.weaponTypes) and (i == build.mainSocketGroup or worn and e.weaponTypes[worn.base.type]) then t_insert(sets, e.weaponTypes) end
					if e.skillTypes and SkillType.RequiresShield and e.skillTypes[SkillType.RequiresShield] and off and SHIELDS[off.type] then shield = true end
				end
			end
		end
	end
	return function(kind) for _, set in ipairs(sets) do if not set[kind] then return false end end return true end, shield
end

-- What a rare could reach on a base, without building it: the best modifiers taken one by one.
local function roughRare(calc, slotName, baseName, q, cost, useless)
	local base = bases[baseName]
	local template = blankText(baseName, q.ilvl or 82, 0)
	local blank = newItem(template)
	local function value(picks) return worth(profile(output(calc, slotName, withMods(template, picks))), q.weight, cost) end
	local plain, gains = value({}), { Prefix = {}, Suffix = {} }
	for _, s in ipairs(modSeries(blank)) do
		if not useless[s.key] then
			s.mod = s.mods[tierFor(s, q.tier)]
			local ok, v = pcall(value, { s })
			local gain = ok and v - plain or 0
			-- a modifier that does nothing on one weapon does nothing on the others
			if gain <= 0.01 then useless[s.key] = true else t_insert(gains[s.type], { gain = gain, mod = s.mod }) end
		end
	end
	local picks = {}
	for _, list in ordered(gains) do
		t_sort(list, function(a, b) return a.gain > b.gain end)
		for i = 1, m_min(#list, 3) do t_insert(picks, { type = "Prefix", mod = list[i].mod }) end
	end
	local item = withMods(template, picks)
	return worth(profile(output(calc, slotName, item)), q.weight, cost), item
end

-- A weapon the main skill cannot do without is needed whatever else is worn, and with it the attributes of its best bases.
function judge.arm(weapons)
	for _, base in pairs(weapons.asked and bases or {}) do
		local req = base.req or {}
		if base.type == weapons.main and (req.level or 0) <= build.characterLevel then
			for _, a in ipairs(ATTRIBUTES) do judge.has[a] = m_max(judge.has[a], req[a:lower()] or 0) end
		end
	end
end

-- The kind of weapon the build wants, tried with nothing else on: the tree, the gems and the habits of other players decide.
-- Changing weapon changes how the build is played, so today's kind wins when it is close.
local function chooseWeapons(q, slots)
	local free, one, two = {}, arms.hand(1), arms.hand(2)
	for _, s in ipairs(slots) do
		free[s.name] = true
		if s.kind:find("^Weapon") then place(s.name, nil) end
	end
	if not free[one] then return nil end
	covered(true)
	local calc, now = calculator()
	local worn, off = owned(one), owned(two)
	local allowed, shield = gemNeeds()
	local asked = not allowed("Bow") or not allowed("Wand")
	-- something held in the other hand for good leaves no choice
	if not free[two] and off and worn then allowed = function(kind) return kind == worn.base.type end end
	local skip, useless, uselessOff = {}, {}, {}
	for _, n in ipairs(q.skip or {}) do skip[n] = true end
	local function best(slotName, seen, only)
		local list = {}
		for _, b in ipairs(rankBases(calc, now, slotName, q.weight, FREE, 1, false)) do
			if b.score > -huge and only(b.type) and (not list[b.type] or b.score > list[b.type].score) then list[b.type] = b end
		end
		local out, sorted = {}, {}
		for kind, b in ordered(list) do
			local ok, v, item = pcall(roughRare, calc, slotName, b.name, q, FREE, seen)
			if ok then out[kind] = { type = kind, value = v + likesRare(slotName), item = item } end
		end
		for _, u in ordered(main.uniqueDB.list, true) do
			if u.base and only(u.base.type) and not skip[u.title] and obtainable(u) and not forOthers(u) and fits(u, slotName) then
				local ok, p = pcall(function() return profile(output(calc, slotName, u)) end)
				local v = ok and worth(p, q.weight, FREE) + likesUnique(slotName, u)
				if v and (not out[u.base.type] or v > out[u.base.type].value) then out[u.base.type] = { type = u.base.type, value = v, item = u } end
			end
		end
		for kind, o in ordered(out) do o.value = o.value + likesType(slotName, kind); t_insert(sorted, o) end
		t_sort(sorted, function(a, b) if a.value ~= b.value then return a.value > b.value end return a.type < b.type end)
		return sorted
	end
	local first = best(one, useless, allowed)
	local pairsOf, tried, hold = {}, 0, {}
	for _, o in ipairs(first) do
		-- without other builds to look at, the kind of weapon worn is the best hint of what the build is made for
		local mine = not meta and worn and worn.base.type == o.type
		if tried < 4 or mine then
			tried = tried + 1
			place(one, o.item)
			answer({ progress = 0.02 * tried, text = one })
			local seconds = free[two] and best(two, uselessOff, function(kind) return not shield or SHIELDS[kind] or false end) or {}
			local second = seconds[1]
			for _, x in ipairs(seconds) do if mine and off and alike(off.base.type, x.type) and x.value > second.value - 6 then second = x end end
			if second or not shield then t_insert(pairsOf, { main = o.type, off = second and second.type or false, value = second and second.value or o.value, mine = mine }); hold[pairsOf[#pairsOf]] = { o.item, second and second.item } end
		end
	end
	place(one, nil)
	covered(false)
	t_sort(pairsOf, function(a, b) return a.value > b.value end)
	local win = pairsOf[1]
	for _, x in ipairs(pairsOf) do if x.mine and x.value > win.value - 6 then win = x end end
	-- a build made to fight with bare hands
	if not worn and worth(now, q.weight, FREE) > (win and win.value or -huge) then return { main = "None", off = false, list = pairsOf } end
	return win and { main = win.main, off = win.off, asked = asked, list = pairsOf }, win and hold[win] or nil
end

-- PoE 2 calls its emotions by the last word of their name, PoE 1 writes the oils without spaces
local function recipeAllowed(recipe, allowed)
	if not allowed then return true end
	for _, n in ipairs(recipe) do
		local known = allowed[(n:gsub("(%l)(%u)", "%1 %2"))]
		if not known then for name in pairs(allowed) do if name:sub(-#n - 7) == "Liquid " .. n and not name:find("^Ancient") then known = true end end end
		if not known then return false end
	end
	return true
end
-- Goes through a long list a bit at a time: a question with a `budget` in seconds stops there and says where to go on from,
-- so that whoever asks something quick in the meantime does not wait for the end.
local function inParts(q, list, each)
	local began = os.clock()
	local step = q.step or 1
	for i = q.from or 1, #list, step do
		each(list[i])
		if q.budget and i + step <= #list and os.clock() - began > q.budget then return i + step end
	end
end
-- the best anoint for an amulet; `allowed` holds the oils that can be paid for
local function rankAnoints(calc, before, amulet, weight, allowed, q)
	local bare = newItem(amulet:BuildRaw())
	bare.enchantModLines = {}
	bare:BuildAndParseRaw()
	bare:BuildModList()
	local seen, out, list = {}, {}, {}
	for _, node in ordered(build.spec.tree.nodes) do
		if node.recipe and #node.recipe > 0 and node.modKey ~= "" and not seen[node.dn] and not build.spec.allocNodes[node.id] and recipeAllowed(node.recipe, allowed) then
			seen[node.dn] = true
			t_insert(list, node)
		end
	end
	local next = inParts(q or {}, list, function(node)
		local d = delta(before, calc({ repSlotName = "Amulet", repItem = bare, addNodes = { [node] = true } }), weight)
		d.name, d.id, d.lines, d.recipe = node.dn, node.id, node.sd, node.recipe
		t_insert(out, d)
	end)
	return out, next
end

-- the version of a unique that suits the build, when it exists in several
local function bestVariant(calc, slotName, source, weight, cost)
	local names = source.variantList
	if not names or #names < 2 or #names > 150 then return source end
	for _, n in ipairs(names) do if n:find("^Pre ") or n:find("Legacy") or n == "Current" then return source end end
	local copy, list = newItem(source:BuildRaw()), {}
	for v = 1, #names do
		copy.variant = v
		copy:BuildModList()
		local ok, w = pcall(function() return worth(profile(output(calc, slotName, copy)), weight, cost) end)
		if ok then t_insert(list, { v = v, w = w }) end
	end
	t_sort(list, function(a, b) return a.w > b.w end)
	if not list[1] then return source end
	copy.variant = list[1].v
	-- further choices: the next best, never the same modifier twice
	local function textOf(v)
		local text = {}
		for _, l in ipairs(copy.explicitModLines) do if l.variantList and l.variantList[v] then t_insert(text, l.line) end end
		return table.concat(text, "/")
	end
	local taken, i = { [textOf(list[1].v)] = true }, 2
	for k = 1, 5 do
		local suffix = k == 1 and "" or k
		if copy["hasAltVariant" .. suffix] then
			while list[i] and taken[textOf(list[i].v)] do i = i + 1 end
			if list[i] then copy["variantAlt" .. suffix] = list[i].v; taken[textOf(list[i].v)] = true end
		end
	end
	copy:BuildAndParseRaw()
	copy:BuildModList()
	return copy
end

-- Finds the gear the build wants, starting from no gear at all: what is worn today plays no part.
-- With other builds to learn from there are two ways in, and the caller takes the one with the higher value: from what
-- those players wear, or (q.plain) from the calculations alone. Both are judged alike, habits included.
-- Slots are filled in turn, several times, each one knowing the others; missing resistances and attributes
-- weigh little in the first round and in full at the end, so they end up where they cost least.
function commands.bis(q)
	local runes, skip = allowedRunes(q.runes), {}
	for _, n in ipairs(q.skip or {}) do skip[n] = true end
	local calc, worn = calculator()
	spiritAllowed = worn.LackSpirit
	-- where nearly all the damage comes from the main skill, the search does without the Full DPS; sets are still compared with it
	local function settle()
		quick = false
		local o = calc()
		local full = num(o.FullDPS)
		quick = full == 0 or math.abs(num(o.CombinedDPS) + (o.Minion and num(o.Minion.CombinedDPS) or 0) - full) < 0.15 * full
	end
	settle()
	q.useless, q.fresh = {}, true
	local slots, kept, mine, moved = clearSet(q.locks or {})
	local one, two = arms.hand(1), arms.hand(2)
	local bare = profile(calc())
	judge.has = {}
	for _, a in ipairs(ATTRIBUTES) do judge.has[a] = m_max(bare[a], bare["Req" .. a]) end
	-- a weapon worn in the other set for the skill it gives already does its job from there
	local there = { moved and moved.item or nil }
	for name, x in pairs(plan and plan.pieces or {}) do if x.other then t_insert(there, itemIn(name)) end end
	for _, item in ipairs(there) do skip[item.title] = true; q.skip = { item.title, unpack(q.skip or {}) } end
	-- What stays has sockets as well: its runes are shared out with everything else, or a resistance the build is short of
	-- would cost a modifier on a rare while a socket holds something it needs less.
	local held = {}
	local function emptied(item)
		local n = m_max(socketsOf(item.base), item.itemSocketCount or 0)
		local bare = newItem(item:BuildRaw())
		for i = 1, #(bare.runes or {}) do bare.runes[i] = "None" end
		bare:UpdateRunes()
		bare.itemSocketCount, bare.sockets, bare.runes = n, {}, {}
		for k = 1, n do bare.sockets[k], bare.runes[k] = { color = "S", group = k }, "None" end
		bare:BuildAndParseRaw()
		bare:BuildModList()
		return bare
	end
	for _, k in ipairs(kept) do
		local item = isPoe2 and mine[k.slot]
		if item and not item.corrupted and (item.base.weapon or item.base.armour) then
			local ok, bare = pcall(emptied, item)
			if ok and (bare.itemSocketCount or 0) > 0 then t_insert(held, { held = true, name = k.slot, kind = k.slot, own = item, item = item, picks = {}, rare = { template = bare:BuildRaw(), each = 0, base = item.base.name or k.slot } }) end
		end
	end
	-- the starting point: the uniques that many players of this build wear
	local seeds, byTitle = {}, {}
	heed = not q.plain
	if meta and heed then
		for _, u in ordered(main.uniqueDB.list, true) do if u.base and u.title and not skip[u.title] and obtainable(u) and not forOthers(u) then byTitle[u.title] = u end end
		for _, s in ipairs(slots) do
			local m, top = s.kind ~= "Jewel" and metaSlot(s.name), nil
			for title, share in pairs(m and m.uniques or {}) do
				local taken = false
				for _, other in pairs(seeds) do if other.title == title then taken = true end end
				if share >= 0.25 and byTitle[title] and not taken and fits(byTitle[title], s.name) and (not top or share > m.uniques[top] or share == m.uniques[top] and title < top) then top = title end
			end
			if top then seeds[s.name] = bestVariant(calc, s.name, byTitle[top], q.weight, FREE); place(s.name, seeds[s.name]) end
		end
	end
	local weapons, hold = q.weapons, nil
	if not weapons then weapons, hold = chooseWeapons(q, slots); weapons = weapons or {} end
	judge.arm(weapons)
	-- The calculator decides when it is made whether to add up the Full DPS, and with nothing in the hands it does not:
	-- make it again with the weapon just chosen, so that a build imported without gear is measured like any other.
	if hold then
		place(one, hold[1])
		if hold[2] then place(two, hold[2]) end
		calc = calculator(true)
		settle()
		for _, s in ipairs(slots) do if s.kind:find("^Weapon") then place(s.name, seeds[s.name]) end end
	end
	if seeds[one] and seeds[one].base.type ~= weapons.main then seeds[one] = nil end
	if seeds[two] and seeds[two].base.type ~= weapons.off then seeds[two] = nil end
	for i = #slots, 1, -1 do if slots[i].name == two and weapons.off == false then table.remove(slots, i) end end
	-- the kind of base a slot takes: only the hands have a choice, made above
	local function want(slotName) return slotName == one and weapons.main or slotName == two and weapons.off or false end
	local function totals(p)
		return { p.FireResist + p.FireResistOverCap, p.ColdResist + p.ColdResistOverCap, p.LightningResist + p.LightningResistOverCap, p.Str, p.Dex, p.Int, p.SpiritUnreserved,
			-- with the resistances pretended to be there, what is left of them is the maximum: some items lower it
			p.FireResist, p.ColdResist, p.LightningResist }
	end
	-- Shares the required resistances, attributes and Spirit among all the rares at once. Every modifier gets its worth
	-- apart from them and what it brings towards them; a price per missing point is raised until the needs are met.
	local NEEDS = 10
	local function balance()
		covered(true)
		local free = { res = 0, chaos = FULL.chaos, attr = 0, spirit = 0, mana = FULL.mana }
		local state = profile(calc())
		local value, have = worth(state, q.weight, free), totals(state)
		local rares, known, all = {}, {}, { unpack(slots) }
		for _, h in ipairs(held) do t_insert(all, h) end
		for _, s in ipairs(all) do
			if s.rare then
				local r, blank, list, on = s.rare, newItem(s.rare.template), {}, {}
				-- rings and jewels on the same base: what a modifier brings is the same on each
				local twin = known[s.kind .. r.base] or {}
				known[s.kind .. r.base] = twin
				for _, p in ipairs(s.picks) do on[p.key] = (on[p.key] or 0) + 1 end
				local base = blank.base
				local function add(m, text)
					local needed = text:find("Resistance") or text:find("to Strength") or text:find("to Dexterity") or text:find("to Intelligence") or text:find("Attributes") or text:find("to Spirit") or text:find("Maximum %a+ Resistance") or text:find("Maximum Elemental")
					if twin[m.key] then
						m.g, m.c = twin[m.key].g, twin[m.key].c
						t_insert(list, m)
					elseif on[m.key] or needed or not q.useless[m.key] then
						local picks = {}
						if on[m.key] then
							local dropped = false
							for _, p in ipairs(s.picks) do if p.key == m.key and not dropped then dropped = true else t_insert(picks, p) end end
						else
							for _, p in ipairs(s.picks) do t_insert(picks, p) end
							-- one more than fits, so that the others stay in place
							if m.rune then for i, p in ipairs(picks) do if p.rune then table.remove(picks, i) break end end end
							t_insert(picks, m)
						end
						local ok, p = pcall(function() return profile(output(calc, s.name, withMods(r.template, picks))) end)
						if ok then
							local sign, tot = on[m.key] and -1 or 1, totals(p)
							m.g, m.c = sign * (worth(p, q.weight, free) - value) + (m.like or 0), {}
							for k = 1, NEEDS do m.c[k] = sign * (tot[k] - have[k]) end
							-- a rune that takes resistances away is a drawback like those of uniques: it counts twice
							for k = 1, 3 do m.g = m.g + judge.RES * m_min(m.c[k], 0) end
							t_insert(list, m)
							twin[m.key] = m
						end
					end
				end
				for _, m in ipairs(s.held and {} or modSeries(blank, true)) do
					m.tier = tierFor(m, q.tier)
					m.mod, m.key = m.mods[m.tier], blank.type .. (base.subType or "") .. m.key
					m.like = likesMod(s.name, m.mod)
					add(m, table.concat(m.mod, " "))
				end
				for _, m in ipairs(runeSeries(blank, runes)) do add(m, table.concat(m.text, " ")) end
				t_insert(rares, { s = s, list = list, room = { Prefix = r.each, Suffix = r.each, Rune = blank.itemSocketCount or 0, Exarch = 1, Eater = 1 }, mods = m_min(q.mods or 6, r.each * 2) })
			end
		end
		-- what is missing once the modifiers on the rares are taken away
		local need = { 75, 75, 75, state.ReqStr, state.ReqDex, state.ReqInt, -spiritAllowed, 75, 75, 75 }
		for k, e in ipairs(CAPPED) do need[k], need[k + 7] = unwanted[e] and -huge or need[k] + 300, unwanted[e] and -huge or 75 end
		for k = 1, NEEDS do need[k] = need[k] - have[k] end
		for _, r in ipairs(rares) do
			local seen = {}
			for _, p in ipairs(r.s.picks) do for _, m in ipairs(r.list) do if m.key == p.key and not (seen[m.key] and not m.rune) then seen[m.key] = true; for k = 1, NEEDS do need[k] = need[k] + m.c[k] end break end end end
		end
		-- Prices alone swing: the pieces buy the same thing all at once or not at all, and some needs stay uncovered while others
		-- are covered four times over. From there one modifier at a time is exchanged, as long as the whole gets better.
		local function lacking(sum, old, new)
			local v = 0
			for k = 1, NEEDS do
				local short = need[k] - sum[k] + (old and old.c[k] or 0) - (new and new.c[k] or 0)
				if short > 0 then v = v + short * ((k <= 3 or k > 7) and CAP.set or 2) end
			end
			return v
		end
		local function exchanged(pick)
			local sum, gain, out = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, 0, {}
			for i, chosen in ipairs(pick) do
				out[i] = { unpack(chosen) }
				for _, m in ipairs(chosen) do gain = gain + m.g; for k = 1, NEEDS do sum[k] = sum[k] + m.c[k] end end
			end
			for _ = 1, 80 do
				local now, top, at = lacking(sum), 1e-6, nil
				for i, r in ipairs(rares) do
					local chosen, count, used, copies = out[i], { Prefix = 0, Suffix = 0, Rune = 0, Exarch = 0, Eater = 0 }, {}, {}
					for _, m in ipairs(chosen) do
						count[m.type] = count[m.type] + 1
						if m.rune then copies[m] = (copies[m] or 0) + 1 else used[m.group] = m end
					end
					for j = 1, #chosen + 1 do
						local old = chosen[j]
						for _, m in ipairs(r.list) do
							local same = old and old.type == m.type
							local free = same or count[m.type] < r.room[m.type] and (not AFFIX[m.type] or old and AFFIX[old.type] or count.Prefix + count.Suffix < r.mods)
							if free and m ~= old and (m.rune and (copies[m] or 0) < (m.limit or 9) or not m.rune and (not used[m.group] or used[m.group] == old)) then
								local v = m.g - (old and old.g or 0) + now - lacking(sum, old, m)
								if v > top then top, at = v, { i, j, old, m } end
							end
						end
					end
				end
				if not at then break end
				local i, j, old, m = unpack(at, 1, 4)
				out[i][j] = m
				gain = gain + m.g - (old and old.g or 0)
				for k = 1, NEEDS do sum[k] = sum[k] + m.c[k] - (old and old.c[k] or 0) end
			end
			return { total = gain - lacking(sum), pick = out }
		end
		local price, best, first = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, nil, nil
		for step = 1, 400 do
			local sum, gain, pick = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, 0, {}
			for i, r in ipairs(rares) do
				local order = {}
				for _, m in ipairs(r.list) do
					local v = m.g
					for k = 1, NEEDS do v = v + price[k] * m.c[k] end
					if v > 0 then t_insert(order, { m = m, v = v }) end
				end
				t_sort(order, function(a, b) return a.v > b.v end)
				local used, count, chosen = {}, { Prefix = 0, Suffix = 0, Rune = 0, Exarch = 0, Eater = 0 }, {}
				for _, o in ipairs(order) do
					local m = o.m
					local times = m.rune and m_min(r.room.Rune - count.Rune, m.limit or 9) or 1
					for _ = 1, times do
						if (m.rune or (not used[m.group] and (not AFFIX[m.type] or count.Prefix + count.Suffix < r.mods))) and count[m.type] < r.room[m.type] then
							if not m.rune then used[m.group] = true end
							count[m.type] = count[m.type] + 1
							t_insert(chosen, m)
							gain = gain + m.g
							for k = 1, NEEDS do sum[k] = sum[k] + m.c[k] end
						end
					end
				end
				pick[i] = chosen
			end
			local total = gain
			for k = 1, NEEDS do
				local short = need[k] - sum[k]
				if short > 0 then total = total - short * ((k <= 3 or k > 7) and CAP.set or 2) end
				price[k] = m_max(price[k] + short * 0.02 / (1 + step / 40), 0)
			end
			if not first or total > first or step % 40 == 0 then
				first = m_max(first or total, total)
				local better = exchanged(pick)
				if not best or better.total > best.total then best = better end
			end
		end
		covered(false)
		for i, r in ipairs(rares) do
			local ok, item = pcall(withMods, r.s.rare.template, best.pick[i])
			if ok then
				r.s.item, r.s.picks = item, best.pick[i]
				for _, m in ipairs(best.pick[i]) do m.at = m.g end
				place(r.s.name, item)
			end
		end
	end

	local function valueOf(slotName, item, cost) local p = profile(output(calc, slotName, item)); return worth(p, q.weight, cost), p end
	-- a unique allowed once is no candidate when another slot has it
	local function spare(s, u)
		local n = 0
		for _, o in ipairs(slots) do if o ~= s and o.item and o.item.title == u.title and o.item.rarity == u.rarity then n = n + 1 end end
		return n < (u.limit or 9), n
	end
	-- somebody has to set off what the main skill leaves on the ground: without, no figure means anything
	local missing = false
	for _, n in ipairs(plan and plan.needs or {}) do
		if n.what == "detonator" then
			missing = true
			-- what sets it off now may be in one of the slots to fill
			for _, b in ipairs(n.by) do
				local gone = b.idle or false
				for _, o in ipairs(slots) do gone = gone or o.name == b.slot and not (moved and moved.from == b.slot) end
				if not gone then missing = false end
			end
		end
	end
	local function setsOff(item) if trailOf(item) then return true end for _, g in ipairs(item and item.grantedSkills or {}) do local e = data.skills[g.skillId]; if e and detonates(e) then return true end end return false end
	local function liked(s, item, with, without)
		if item.rarity == "UNIQUE" or item.rarity == "RELIC" then
			local _, twice = spare(s, item)
			local extra = -judge.FLEX - judge.toll(with or profile(output(calc, s.name, item)), without or profile(output(calc, s.name, nil)), q.weight)
			if missing and setsOff(item) then
				local first = true
				for _, o in ipairs(slots) do if o ~= s and setsOff(o.item) then first = false end end
				if first then extra = extra + 100 end
			-- others wear it for something that a piece of this build already does
			elseif setsOff(item) then twice = 1 end
			return (twice > 0 and 0 or likesUnique(s.name, item)) + extra
		end
		-- the habits about its modifiers only choose among modifiers: added here they would keep any unique out
		return likesRare(s.name)
	end
	local scanned = {}
	local function uniquesFor(s, cost)
		local list = {}
		if not scanned[s.kind] then
			for _, u in ordered(main.uniqueDB.list, true) do
				if u.base and not skip[u.title] and obtainable(u) and not forOthers(u) and fits(u, s.name) and (not want(s.name) or u.base.type == want(s.name)) then
					local item = u
					if q.tier == 1 then item = bestVariant(calc, s.name, u, q.weight, cost) end
					t_insert(list, { item = item })
				end
			end
		else list = scanned[s.kind] end
		local out, without = {}, profile(output(calc, s.name, nil))
		for _, u in ipairs(list) do
			if spare(s, u.item) then
				local ok, v, with = pcall(valueOf, s.name, u.item, cost)
				if ok then t_insert(out, { item = u.item, value = v + liked(s, u.item, with, without) }) end
			end
		end
		t_sort(out, function(a, b) return a.value > b.value end)
		if not scanned[s.kind] then
			scanned[s.kind] = {}
			for i = 1, m_min(#out, 7) do scanned[s.kind][i] = out[i] end
		end
		return out
	end
	-- the best runes for a unique, which has its own sockets
	local function withRunes(s, u, cost)
		local base = u.item.base
		local n = (base.weapon or base.armour) and socketsOf(base) or 0
		local option = { item = u.item, value = u.value, picks = {} }
		for _, r in ipairs(u.item.runes or {}) do if r ~= "None" then return option end end
		n = m_max(n, u.item.itemSocketCount or 0)
		if n == 0 then return option end
		local copy = newItem(u.item:BuildRaw())
		copy.itemSocketCount, copy.sockets, copy.runes = n, {}, {}
		for k = 1, n do copy.sockets[k], copy.runes[k] = { color = "S", group = k }, "None" end
		local ok, item, picks, v = pcall(function()
			local text = copy:BuildRaw()
			return fill(calc, s.name, text, runeSeries(newItem(text), runes, q.useless), { Prefix = 0, Suffix = 0, Rune = n, mods = 0 }, q.weight, cost)
		end)
		if ok and v + liked(s, u.item) > option.value then option.item, option.picks, option.value = item, picks, v + liked(s, u.item) end
		return option
	end

	-- the best set seen so far, by the full measure
	local best
	local function measure()
		local was, fast = heed, quick
		heed, quick = true, false
		local v = worth(profile(calc()), q.weight)
		for _, s in ipairs(slots) do if s.item then v = v + liked(s, s.item) end end
		heed, quick = was, fast
		return v
	end
	local function remember()
		local v = measure()
		if best and v <= best.value then return false end
		local gain = best and v - best.value or huge
		best = { value = v, sets = {}, held = {} }
		for i, h in ipairs(held) do best.held[i] = { item = h.item, picks = h.picks } end
		for i, s in ipairs(slots) do best.sets[i] = { item = s.item, picks = s.picks, options = s.options, rare = s.rare, valuable = s.valuable } end
		return gain > 0.3
	end
	local steps, done = 4 * #slots, 0
	-- first two rounds: everything but resistances and attributes, which are shared out afterwards;
	-- then every slot is looked at again with the others in place
	local function round(n, cost, wide)
		local basesOf, onlyOf = {}, {} -- what the first slot of a kind has found out in this round
		for _, s in ipairs(slots) do
			answer({ progress = m_min(done / steps, 0.98), text = s.name })
			done = done + 1
			if not (n == 1 and s.seed) then
				local before = s.item
				place(s.name, nil)
				local options = {}
				-- a slot that started with a unique has not looked at its bases yet
				if wide or not s.bases then
					if basesOf[s.kind] then s.bases = basesOf[s.kind]
					else
						local now, some = profile(output(calc, s.name, nil)), s.kind == "Jewel" and 4 or 2
						s.bases = {}
						for _, b in ipairs(rankBases(calc, now, s.name, q.weight, cost, 1, want(s.name))) do
							if not b.other and b.score > -huge and #s.bases < some then t_insert(s.bases, b.name) end
						end
					end
				end
				for _, base in ipairs(s.bases) do
					local same = s.kind .. base
					-- runes and implicits come in once the rest is roughly in place
					local ok, r = pcall(bestRare, calc, s.name, base, { tier = q.tier, mods = q.mods, ilvl = q.ilvl, weight = q.weight, runes = runes, noRunes = n == 1, useless = q.useless, only = onlyOf[same], fresh = true }, cost)
					if ok then
						t_insert(options, { item = r.item, value = r.value + likesRare(s.name), picks = r.picks, rare = { template = r.template, each = r.each, base = base }, ranking = r.ranking, chosen = chosenGain(r), type = r.blank.type })
						if not onlyOf[same] then
							onlyOf[same] = {}
							for i = 1, m_min(#r.ranking, 20) do if r.ranking[i].gain > 0 then onlyOf[same][r.ranking[i].key] = true end end
						end
					else io.stderr:write("bis ", tostring(r), "\n") end
				end
				t_sort(options, function(a, b) return a.value > b.value end)
				if options[1] then
					local o = options[1]
					-- which jewel is best depends on all the rest, which is not there yet the first time
					s.bases = { o.rare.base, s.kind == "Jewel" and options[2] and options[2].rare.base or nil }
					if not basesOf[s.kind] then basesOf[s.kind] = { o.rare.base, options[2] and options[2].rare.base } end
					-- what to look for when buying a rare for this slot, even when a unique wins
					s.valuable = { type = o.type, chosen = o.chosen, mods = {} }
					for i = 1, m_min(#o.ranking, 24) do if o.ranking[i].gain > 0.05 and o.ranking[i].hash then t_insert(s.valuable.mods, o.ranking[i]) end end
				end
				if n > 1 then
					local found = uniquesFor(s, cost)
					for i = 1, m_min(#found, 3) do t_insert(options, withRunes(s, found[i], cost)) end
				end
				if before and (n > 2 or s.seed) then t_insert(options, { item = before, value = valueOf(s.name, before, cost) + liked(s, before), picks = s.picks, rare = s.rare, kept = true }) end
				t_sort(options, function(a, b) return a.value > b.value end)
				local win = options[1]
				if win then s.item, s.picks, s.rare, s.options = win.item, win.picks, win.rare, options end
				place(s.name, s.item)
			end
		end
	end
	local function start(seeds)
		for _, s in ipairs(slots) do
			s.item, s.picks, s.rare, s.options, s.seed = seeds[s.name], {}, nil, nil, seeds[s.name] ~= nil
			place(s.name, s.item)
		end
	end
	local function search()
		q.useless = {}
		findUnwanted(calc)
		covered(true)
		round(1, FREE, true)
		round(2, FREE, false)
		covered(false)
		q.useless = setmetatable({}, { __index = q.useless })
		for _, h in ipairs(held) do h.item, h.picks = newItem(h.rare.template), {}; place(h.name, h.item) end
		balance()
		balance()
		remember()
		q.useless = {}
		-- where a gap costs little the search moves more freely: the resistances are shared out once more after it
		if FULL.res > CAP.item then
			local strict = FULL.res
			FULL.res = CAP.item
			round(3, FULL, false)
			FULL.res = strict
			remember()
			balance()
			remember()
		end
		round(3, FULL, false)
		if remember() then round(4, FULL, false); remember() end
	end
	start(seeds)
	search()
	-- A set can be more than its pieces: some uniques only pay off together, and one slot at a time never finds them.
	-- With no other build to learn that from, and only if today's gear beats what was found, its uniques are the hint.
	local today = {}
	for _, h in ipairs(held) do place(h.name, h.own) end
	for _, s in ipairs(slots) do
		local item = mine[s.name]
		s.item, s.picks = item, {}
		place(s.name, item)
		if item and s.kind ~= "Jewel" and (item.rarity == "UNIQUE" or item.rarity == "RELIC") and not (moved and moved.from == s.name) then today[s.name] = item end
	end
	if not meta and next(today) and measure() > best.value then
		steps = done + 4 * #slots
		start(today)
		search()
	end
	quick = false
	for i, s in ipairs(slots) do
		local b = best.sets[i]
		s.item, s.picks, s.options, s.rare, s.valuable = b.item, b.picks, b.options, b.rare, b.valuable
		place(s.name, s.item)
	end
	for i, h in ipairs(held) do h.item, h.picks = best.held[i].item, best.held[i].picks; place(h.name, h.item) end
	-- the anoint goes on last, when everything else is known
	for _, s in ipairs(slots) do
		if s.name == "Amulet" and s.item then
			answer({ progress = 0.985, text = s.name })
			settle()
			local top
			for _, d in ipairs(rankAnoints(calc, profile(calc()), s.item, q.weight, runes)) do
				d.score = d.score + likesMod(s.name, { "Allocates " .. d.name }) * 4
				if not top or d.score > top.score then top = d end
			end
			if top and top.score > 0 then
				local item = newItem(s.item:BuildRaw())
				item.enchantModLines = { { enchant = true, line = "Allocates " .. top.name } }
				item:BuildAndParseRaw()
				item:BuildModList()
				s.item = item
				place(s.name, item)
			end
		end
	end
	quick = false
	local after, out = profile(calc()), {}
	for _, h in ipairs(held) do
		local now = worth(after, q.weight)
		local better = withRunes({ name = h.name }, { item = newItem(h.rare.template), value = -huge }, FULL)
		if #better.picks > 0 and better.value > now + 0.5 then h.item, h.picks, now = better.item, better.picks, better.value end
		-- other runes only if they are worth it
		if h.item ~= h.own and now <= valueOf(h.name, h.own, FULL) + 0.5 then h.item = h.own end
		place(h.name, h.item)
		after = profile(calc())
		if h.item ~= h.own then t_insert(out, { slot = h.name, item = describeItem(h.item), raw = h.item:BuildRaw(), mods = describePicks(h.picks), itemType = h.item.type, subType = h.item.base.subType, others = {}, runes = true }) end
	end
	-- the weapon worn for its skill goes to the other set once a better one has taken its place, together with the off-hand that
	-- is left over; nothing else there can be used with it
	if moved then
		local won, second
		for _, s in ipairs(slots) do if s.name == one then won = s.item elseif s.name == two then second = s.item end end
		local off, old = arms.hand(2, arms.other()), mine[two]
		moved.out = {}
		for _, name in ipairs({ moved.to, off }) do local item = itemIn(name); if item then t_insert(moved.out, nameOf(item)) end end
		if won and worth(after, q.weight) > valueOf(one, moved.item, FULL) + 0.3 then
			place(moved.to, moved.item)
			t_insert(out, { slot = moved.to, item = describeItem(moved.item), raw = moved.item:BuildRaw(), itemType = moved.item.type, others = {}, mods = {}, moved = { from = one, reason = moved.reason, out = #moved.out > 0 and moved.out or nil, lost = #moved.lost > 0 and moved.lost or nil } })
			local free = old and second and second:BuildRaw() ~= old:BuildRaw() and fits(old, off)
			place(off, free and old or nil)
			if free then t_insert(out, { slot = off, item = describeItem(old), raw = old:BuildRaw(), itemType = old.type, others = {}, mods = {}, moved = { from = two } }) end
			after = profile(calc())
		else
			t_insert(kept, { slot = one, reason = moved.reason, item = describeItem(moved.item) })
			for i = #slots, 1, -1 do if slots[i].name == one then table.remove(slots, i) end end
			place(one, moved.item)
			after, moved = profile(calc()), nil
		end
	end
	-- a worn item that does the job as well as the wanted one is no change to make; the wanted one is shown all the same
	local now = after
	for _, s in ipairs(slots) do
		local own = not (moved and moved.from == s.name) and mine[s.name]
		if own and s.item then
			local ok, v = pcall(valueOf, s.name, own, FULL)
			if ok and v >= worth(now, q.weight) - 0.3 then
				s.own = true
				place(s.name, own)
				now = profile(calc())
			end
		end
	end
	for _, s in ipairs(slots) do if s.own then place(s.name, s.item) end end
	for _, s in ipairs(slots) do
		if s.item then
			local others = {}
			for _, o in ipairs(s.options or {}) do
				-- the second choice of rare is only a variation of the first
				if o.item.title ~= s.item.title and not o.kept and not (o.rare and s.rare) and #others < 3 then
					local ok, v, p = pcall(valueOf, s.name, o.item, FULL)
					if ok and judge.wearable(p) then t_insert(others, { item = describeItem(o.item), raw = o.item:BuildRaw(), behind = worth(after, q.weight) + liked(s, s.item) - v - liked(s, o.item, p) }) end
				end
			end
			t_insert(out, { slot = s.name, item = describeItem(s.item), raw = s.item:BuildRaw(), mods = describePicks(s.picks), itemType = s.item.type, subType = s.item.base.subType, others = others, own = s.own, valuable = s.valuable, takes = s.item.rarity ~= "RARE" and judge.takes(after, profile(output(calc, s.name, nil))) or nil,
				-- how far the worn item (or an empty slot) is from the target, with the rest of the set on
				mine = valueOf(s.name, mine[s.name], FULL) - worth(after, q.weight), empty = valueOf(s.name, nil, FULL) - worth(after, q.weight) })
		end
	end
	local attributes = {}
	for _, a in ipairs(ATTRIBUTES) do if after["Req" .. a] > 0 then attributes[a] = { own = bare[a], needed = judge.has[a], asked = after["Req" .. a], total = after[a] } end end
	heed, judge.has = true, nil
	return { attributes = attributes, items = out, kept = kept, weapons = weapons, value = best.value, profile = after, diff = diff(worn, after), score = worth(after, q.weight) - worth(worn, q.weight) }
end

-- From what is worn to the target, one item at a time: each step is the one that helps most at that point.
function commands.path(q)
	local calc, start = calculator()
	local state, left, steps, has, moves = start, {}, {}, {}, {}
	for _, e in ipairs(q.items) do
		local item, cur = newItem(e.raw), itemIn(e.slot)
		-- what goes to the other set makes room for the new weapon: it is one step with it
		if item and e.moved then moves[e.moved] = { slot = e.slot, item = item, was = cur }
		elseif item then
			local same = cur and cur.rarity == item.rarity and (item.rarity == "UNIQUE" or item.rarity == "RELIC") and cur.title == item.title
			local onlyRunes = false
			if same and isPoe2 and item.runes and #item.runes > 0 and table.concat(cur.runes or {}, ",") ~= table.concat(item.runes, ",") then
				-- keep the rolls of the item already owned
				local copy = newItem(cur:BuildRaw())
				copy.itemSocketCount, copy.sockets, copy.runes = item.itemSocketCount, item.sockets, item.runes
				copy:UpdateRunes()
				copy:BuildAndParseRaw()
				copy:BuildModList()
				item, onlyRunes, same = copy, true, false
			end
			if same then t_insert(has, e.slot) else t_insert(left, { slot = e.slot, item = item, onlyRunes = onlyRunes }) end
		end
	end
	local function try(e)
		local ok, d = pcall(testItem, calc, state, e.slot, e.item, q.weight)
		return ok and d or nil
	end
	-- resistances and attributes move from one item to another: some changes only pay off together
	local function bestPair()
		local found
		for i, e in ipairs(left) do
			local was = itemIn(e.slot)
			place(e.slot, e.item)
			for j, o in ipairs(left) do
				local d = i ~= j and try(o)
				if d and (not found or d.score > found.score) then found = { score = d.score, first = i, second = o.slot } end
			end
			place(e.slot, was)
		end
		return found
	end
	local order, partner = {}, nil
	local top, at = worth(start, q.weight), 0
	while #left > 0 do
		local best, index
		for i, e in ipairs(left) do
			local d = try(e)
			if d and (not best or d.score > best.score or partner == e.slot) then best, index = d, i end
			if partner == e.slot then break end
		end
		if not best then break end
		local with
		if partner then with = order[#order].slot
		elseif best.score < 0.5 then
			local pair = #left > 1 and bestPair()
			if pair and pair.score > m_max(best.score, 0) then
				index, best = pair.first, try(left[pair.first])
				partner, with = pair.second, pair.second
			end
		end
		local e = table.remove(left, index)
		if partner == e.slot then partner = nil end
		local cur = itemIn(e.slot)
		best.slot, best.item, best.raw, best.onlyRunes, best.old = e.slot, describeItem(e.item), e.item:BuildRaw(), e.onlyRunes, cur and describeItem(cur) or nil
		best.together = with
		e.cur, e.before = cur, state
		local p = best.p
		finish(state, best)
		best.after = { DPS = p.DPS, TotalEHP = p.TotalEHP, Life = p.Life, EnergyShield = p.EnergyShield }
		t_insert(steps, best)
		place(e.slot, e.item)
		local move = moves[e.slot]
		if move then place(move.slot, move.item); best.moves = { slot = move.slot, item = describeItem(move.item), raw = move.item:BuildRaw() } end
		t_insert(order, e)
		state = p
		if worth(p, q.weight) > top + 0.3 then top, at = worth(p, q.weight), #steps end
	end
	-- the last changes may not be worth the trouble: stop where the build is at its best
	local rest = {}
	for _, e in ipairs(left) do t_insert(rest, e.slot) end
	while #steps > at do
		local e = table.remove(order)
		table.remove(steps)
		place(e.slot, e.cur)
		if moves[e.slot] then place(moves[e.slot].slot, moves[e.slot].was) end
		state = e.before
		t_insert(rest, e.slot)
	end
	-- why each line is there: the new ones with everything on, the old ones with what is worn today
	for i, e in ipairs(order) do steps[i].gives = lineValues(calc, e.slot, e.item, state, q.weight) end
	for _, e in ipairs(order) do place(e.slot, owned(e.slot)) end
	for i, e in ipairs(order) do steps[i].loses = e.cur and lineValues(calc, e.slot, e.cur, start, q.weight) or nil end
	return { steps = steps, has = has, rest = rest, start = start, finish = state, diff = diff(start, state) }
end

---------------------------------------------------------------- tree and gems

do -- Lua allows 200 locals in a file: those used only here end here
-- the nodes to take for a node, with attributes chosen on copies so that the build is not touched
local function pathOf(spec, node, attribute)
	local path, ids, choices = {}, {}, 0
	for _, n in pairs(node.path or {}) do
		t_insert(ids, n.id)
		local source = n.isAttribute and spec.tree.nodes[n.id]
		if source then
			choices = choices + 1
			for _, option in ipairs(source.options) do
				if option.dn == attribute or option.name == attribute then
					n = copyTableSafe(source, true, true)
					spec:ReplaceNode(n, option)
					spec.tree:ProcessStats(n)
					break
				end
			end
		end
		path[n] = true
	end
	return path, ids, choices
end

-- The lines of a node that Path of Building does not understand, and so leaves out of the figures.
local function unread(node)
	local out = {}
	for i, l in ipairs(node.sd or {}) do
		local m = node.mods and node.mods[i]
		if m and not m.combined and (m.extra or not m.list or #m.list == 0) then t_insert(out, strip(l)) end
	end
	return #out > 0 and out or nil
end

function commands.nodes(q)
	local calc, start = calculator()
	local spec, calc, before = onDraft(q, calc, start)
	local attribute = attributeFor(before)
	local add, drop, list = {}, {}, {}
	-- `only`: those somebody else has or has not, all of them, whatever they are worth here
	local only = q.only and {}
	for _, id in ipairs(q.only or {}) do only[id] = true end
	for _, node in ordered(spec.nodes) do
		if only then if only[node.id] and (node.alloc or node.path and node.pathDist and #node.path > 0) then t_insert(list, node) end
		elseif (node.type == "Notable" or node.type == "Keystone") and node.modKey ~= "" and not node.ascendancyName and (node.alloc or node.path and node.pathDist and node.pathDist <= q.distance) then t_insert(list, node) end
	end
	-- What the attributes picked up on the way are worth by themselves: any road gives them, so they are no reason to go here.
	-- Without this, a build short of Dexterity would be sent to whatever stands behind the most travel nodes.
	local picked = {}
	local function fromAttributes(path, choices)
		if choices == 0 then return 0 end
		if not picked[choices] then
			local only = {}
			for n in pairs(path) do if ATTRIBUTE_NODES[n.dn] or n.isAttribute then only[n] = true end end
			picked[choices] = delta(before, calc({ addNodes = only }), q.weight).score
		end
		return m_max(picked[choices], 0)
	end
	local next = inParts(q, list, function(node)
			if not node.alloc then
				local path, ids, choices = pathOf(spec, node, attribute)
				local d = delta(before, calc({ addNodes = path }), q.weight)
				d.name, d.id, d.path, d.kind, d.points, d.lines = node.dn, node.id, ids, node.type, node.pathDist, node.sd
				if choices > 0 then d.choices, d.attribute = choices, attribute end
				-- counted as if nobody ever hit back
				if table.concat(node.sd or {}, " "):find("haven't been Hit Recently") then d.cost, d.score = "una parte vale solo se non ti hanno colpito da poco", d.score > 0 and d.score / 2 or d.score end
				d.score = d.score - fromAttributes(path, choices)
				if d.score > 0.05 and node.pathDist > 1 then
					-- the place itself has to be worth something, not only the road to it
					local road = {}
					for n in pairs(path) do if n.id ~= node.id then road[n] = true end end
					d.own = d.score + fromAttributes(path, choices) - delta(before, calc({ addNodes = road }), q.weight).score
					if d.own <= 0.05 then d.score = 0 end
				end
				if d.score > 0.05 or only then
					d.steps, d.unknown = {}, unread(node)
					-- Path of Building lists the way from the end
					for i = #ids, 1, -1 do local id = ids[i]; local n = spec.nodes[id]; if n and id ~= node.id then t_insert(d.steps, { id = id, name = n.isAttribute and attribute or n.dn, lines = not n.isAttribute and linesOf(n.sd) or nil }) end end
					t_insert(add, d)
				end
			elseif node.alloc and node.depends and (only or node.type ~= "Keystone") then -- a keystone is a choice, not a spare point
				local gone, points, ids = {}, 0, {}
				for _, n in pairs(node.depends) do gone[n] = true; points = points + 1; t_insert(ids, n.id) end
				if only or points <= q.distance then
					local d = delta(before, calc({ removeNodes = gone }), q.weight)
					d.name, d.id, d.path, d.kind, d.points, d.lines = node.dn, node.id, ids, node.type, points, node.sd
					if only or #d.problems == 0 then t_insert(drop, d) end
				end
			end
	end)
	local function perPoint(a, b) return a.score / a.points > b.score / b.points end
	t_sort(add, perPoint)
	t_sort(drop, perPoint)
	while #add > (only and 40 or 25) do table.remove(add) end
	while #drop > (only and 40 or 15) do table.remove(drop) end
	for _, d in ipairs(add) do finish(before, d) end
	for _, d in ipairs(drop) do finish(before, d) end
	return { add = add, drop = drop, next = next }
end

function commands.anoints(q)
	local calc, before = calculator()
	local amulet = itemIn("Amulet")
	if not amulet then error("nella build non c'è un amuleto") end
	local out, next = rankAnoints(calc, before, amulet, q.weight, nil, q)
	t_sort(out, function(a, b) return a.score > b.score end)
	while #out > 40 do table.remove(out) end
	for _, d in ipairs(out) do finish(before, d) end
	return { list = out, next = next, current = amulet.enchantModLines and amulet.enchantModLines[1] and strip(amulet.enchantModLines[1].line):gsub("^Allocates ", "") or nil }
end

-- changes of tree, gems or anoint, each seen as a whole: { alloc = id, dealloc = { id, ... } }, { gem = { name, replaces } } or { anoint = name }
function commands.measure(q)
	local calc, start = calculator()
	local spec, calc, before = onDraft(q, calc, start)
	local out = {}
	for i, t in ipairs(q.list) do
		local o
		if t.gem then
			local group, shown = build.skillsTab.socketGroupList[build.mainSocketGroup], nil
			local at, old, new = #group.gemList + 1, nil, nil
			for k, x in ipairs(group.gemList) do if t.gem.replaces and x.gemData and x.gemData.name == t.gem.replaces then at, old = k, x end end
			for _, g in pairs(data.gems) do if g.name == t.gem.name and g.grantedEffect and g.grantedEffect.support then new = gemInstance(g) end end
			shown = group.displayGemList
			if new then group.gemList[at] = new elseif old then old.enabled = false end
			local ok, r = pcall(calc)
			if new then group.gemList[at] = old elseif old then old.enabled = true end
			group.displayGemList = shown
			o = ok and r
		else
			local how = {}
			if t.alloc then
				local node = spec.nodes[t.alloc]
				how.addNodes = node and pathOf(spec, node, attributeFor(before)) or {}
			end
			if t.dealloc then
				how.removeNodes = {}
				for _, id in ipairs(t.dealloc) do for _, n in pairs((spec.nodes[id] or {}).depends or {}) do how.removeNodes[n] = true end end
			end
			if t.anoint and itemIn("Amulet") then
				local bare = newItem(itemIn("Amulet"):BuildRaw())
				bare.enchantModLines = {}
				bare:BuildAndParseRaw()
				bare:BuildModList()
				how.repSlotName, how.repItem, how.addNodes = "Amulet", bare, {}
				for _, node in pairs(build.spec.tree.nodes) do if node.dn == t.anoint and node.recipe and #node.recipe > 0 then how.addNodes = { [node] = true } end end
			end
			o = calc(how)
		end
		out[i] = o and finish(before, delta(before, o, q.weight)) or false
	end
	return { list = out }
end

-- The same question with something else true about the enemy: how much a support is worth at the end of a fight, or from far away.
local FINISH = 0.35 -- the share of a fight spent with the enemy on low life
local function whileTrue(mods, ask)
	local list = build.configTab.enemyModList
	for _, m in ipairs(mods) do t_insert(list, m) end
	local ok, r = pcall(ask)
	for _ = 1, #mods do table.remove(list) end
	return ok and r or nil
end
local AWAY = 60 -- where an enemy usually is for somebody who shoots or casts: six metres, Path of Building says two

-- Supports for the main skill, judged by what is left of their bonus the way this build is played.
function commands.supports(q)
	local calc, before = calculator()
	local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	if not group or not group.displaySkillList or not group.displaySkillList[1] then error("il gruppo principale non ha un'abilità attiva") end
	local have, slots, families = {}, {}, {}
	for i, gem in ipairs(group.gemList) do
		if gem.gemData then
			have[gem.gemData.name] = true
			if gem.gemData.grantedEffect.support and gem.enabled then t_insert(slots, i); families[plainName(gem.gemData.name)] = i end
		end
	end
	local shown = group.displayGemList
	local function with(index, gem, ask)
		local old = group.gemList[index]
		group.gemList[index] = gem
		local ok, o = pcall(ask)
		group.gemList[index] = old
		group.displayGemList = shown
		return ok and o or nil
	end
	local config = build.configTab
	local function away(ask)
		if (config.input or {}).enemyDistance or not config.placeholder then return ask() end
		local was = config.placeholder.enemyDistance
		config.placeholder.enemyDistance = AWAY
		local ok, r = pcall(ask)
		config.placeholder.enemyDistance = was
		return ok and r or nil
	end
	local lowLife = isPoe2 and { modLib.createMod("Condition:LowLife", "FLAG", true, "Config", { type = "Condition", var = "Effective" }) } or {}
	local finishing = #lowLife > 0 and whileTrue(lowLife, function() return profile(calc()) end) or nil
	local afar = plan and not plan.melee and away(function() return profile(calc()) end) or nil
	-- what a gem does in a place of the group: on paper, and for this build
	local function try(index, gem, name)
		local o = with(index, gem, calc)
		if not o then return nil end
		local d = delta(before, o, q.weight)
		local share, known = senseOf(name)
		d.paper, d.cost, d.share = d.dps, known.cost, share < 1 and share or nil
		if known.far and afar then
			local far = with(index, gem, function() return away(function() return profile(calc()) end) end)
			if far then local x = change(afar, far, q.weight); d.score, d.dps, d.far = x.score, x.dps, true end
		elseif known.finish and finishing then
			local last = with(index, gem, function() return whileTrue(lowLife, function() return profile(calc()) end) end)
			if last then
				local x = change(finishing, last, q.weight)
				d.score, d.dps, d.last = d.score * (1 - FINISH) + x.score * FINISH, d.dps * (1 - FINISH) + x.dps * FINISH, x.dps
			end
		end
		if d.score > 0 then d.score, d.dps = d.score * share, d.dps * share end
		return d
	end
	local function describe(d, g)
		d.name, d.about, d.color, d.lineage = g.name, g.grantedEffect.description and strip(g.grantedEffect.description) or nil, g.grantedEffect.color, g.grantedEffect.isLineage or nil
		d.text = gemText(gemInstance(g))
		return d
	end
	local list, fitting, fit = {}, {}, {}
	for id, g in ordered(data.gems, true) do
		local e = g.grantedEffect
		-- supports that trigger the skill change how it is played: their numbers do not compare
		local trigger = e and (e.isTrigger or g.name:find("^Cast "))
		if e and e.support and not trigger and not e.legacy and not e.fromItem and not e.fromTree and not have[g.name]
			-- "Minion Pact" and the like count for PoB even when the character has no minions
			and not (g.name:find("Minion") and before.ActiveMinionLimit == 0) then
			for _, skill in ipairs(group.displaySkillList) do
				if calcLib.canGrantedEffectSupportActiveSkill(e, skill) then
					fitting[g.name] = g
					t_insert(fit, { id = id, gem = g })
					break
				end
			end
		end
	end
	-- another step of a support already there takes its place
	local function added(g) return try(families[plainName(g.name)] or #group.gemList + 1, gemInstance(g), g.name) end
	-- `scan`: only how much each one is worth, a bit at a time; `known`: what the scan has found, to be ranked and told in full
	if q.scan then
		local next = inParts(q, fit, function(c)
			local d = added(c.gem)
			if d then t_insert(list, { id = c.id, score = d.score, dps = d.dps, paper = d.paper, cost = d.cost, share = d.share }) end
		end)
		return { found = list, next = next }
	end
	local known = {}
	for _, d in ipairs(q.known or {}) do known[d.id] = d end
	for _, c in ipairs(fit) do
		local d = q.known and known[c.id] or not q.known and added(c.gem)
		if d then d.gem = c.gem; t_insert(list, d) end
	end
	t_sort(list, function(a, b) if a.score ~= b.score then return a.score > b.score end return a.gem.name < b.gem.name end)
	local add, swap, skip, useful, seen = {}, {}, {}, {}, {}
	for _, d in ipairs(list) do
		local g = d.gem
		local family = plainName(g.name)
		if not seen[family] and d.score > 0.05 and #add < 15 then
			seen[family] = true
			local step = families[family]
			d.gem = nil
			if not d.p then d = added(g) end
			if step then d.replaces = group.gemList[step].gemData.name end
			t_insert(add, finish(before, describe(d, g)))
			local best
			for _, index in ipairs(step and { step } or slots) do
				local s = try(index, gemInstance(g), g.name)
				if s and s.score > 0.05 and (not best or s.score > best.score) then
					best = s
					best.replaces = group.gemList[index].gemData.name
				end
			end
			if best then t_insert(swap, finish(before, describe(best, g))) end
		end
	end
	t_sort(swap, function(a, b) return a.score > b.score end)
	-- good on paper, no good for this build: said aloud, or somebody will wonder why they are missing
	t_sort(list, function(a, b) return (a.paper or 0) > (b.paper or 0) end)
	for _, d in ipairs(list) do
		if d.gem and d.share == 0 and (d.paper or 0) >= 5 and d.cost and not seen[plainName(d.gem.name)] and #skip < 8 then
			local g = d.gem
			seen[plainName(g.name)] = true
			t_insert(skip, { name = g.name, color = g.grantedEffect.color, dps = d.paper, cost = d.cost, about = strip(g.grantedEffect.description or ""), text = gemText(gemInstance(g)) })
		end
	end
	-- worth it for the damage as well: it stays among those and says there what else it is good for. Otherwise it is only useful.
	local both = {}
	for _, u in ipairs(USEFUL) do
		for _, l in ipairs({ add, swap }) do
			for i = #l, 1, -1 do
				if plainName(l[i].name) == u.name and plan and u.when(plan) then
					if both[u.name] or l[i].dps >= 3 then both[u.name], l[i].good = true, u.good else table.remove(l, i) end
				end
			end
		end
	end
	for _, u in ipairs(USEFUL) do
		local top
		for name, g in pairs(fitting) do if plainName(name) == u.name and (not top or #name > #top.name) then top = g end end
		if top and not families[u.name] and not both[u.name] and plan and u.when(plan) then
			local d = try(#group.gemList + 1, gemInstance(top), top.name)
			if d and d.dps > -25 then d.good = u.good; t_insert(useful, finish(before, describe(d, top))) end
		end
	end
	-- how much each support already in the group is worth
	local present = {}
	for _, index in ipairs(slots) do
		local gem = group.gemList[index]
		local name = gem.gemData.name
		-- the build without it against the build with it, turned round: what its place would lose
		local bare = {}
		for k, v in pairs(gem) do bare[k] = v end
		bare.enabled = false
		local share, known = senseOf(name)
		local o = with(index, bare, calc)
		if o then
			local d = delta(before, o, q.weight)
			if known.far and afar then
				local far = with(index, bare, function() return away(function() return profile(calc()) end) end)
				if far then local x = change(afar, far, q.weight); d.score, d.dps, d.far = x.score, x.dps, true end
			elseif known.finish and finishing then
				local last = with(index, bare, function() return whileTrue(lowLife, function() return profile(calc()) end) end)
				if last then local x = change(finishing, last, q.weight); d.score, d.dps, d.last = d.score * (1 - FINISH) + x.score * FINISH, d.dps * (1 - FINISH) + x.dps * FINISH, x.dps end
			end
			if d.score < 0 then d.score, d.dps, d.share = d.score * share, d.dps * share, share < 1 and share or nil end
			d.cost = known.cost
			for _, u in ipairs(USEFUL) do if u.name == plainName(name) and plan and u.when(plan) then d.good = u.good end end
			describe(d, gem.gemData)
			d.text = gemText(gem)
			t_insert(present, finish(before, d))
		end
	end
	t_sort(present, function(a, b) return a.score > b.score end)
	return { add = add, swap = swap, present = present, skip = skip, useful = useful, links = #group.gemList }
end

end

---------------------------------------------------------------- trying things out

-- Several changes of gear and gems at once, without touching the build: what they do together, and what each one adds to the others.
function commands.trial(q)
	local calc, before = calculator()
	local edits = {}
	for _, e in ipairs(q.items or {}) do
		if not build.itemsTab.slots[e.slot] then error("slot sconosciuto") end
		local item = e.raw and newItem(e.raw) or nil
		if e.raw and not item then error("PoB non riconosce questo item") end
		if item and itemIn(e.slot) then carry(item, e.slot); item:BuildModList() end
		local was = itemIn(e.slot)
		t_insert(edits, { slot = e.slot, item = item, on = function() place(e.slot, item) end, off = function() place(e.slot, was) end })
	end
	for _, e in ipairs(q.groups or {}) do
		local group = build.skillsTab.socketGroupList[e.index]
		if not group then error("gruppo di gemme sconosciuto") end
		local was, now = group.gemList, rebuiltGems(group, e.gems)
		t_insert(edits, { group = e.index, on = function() setGems(group, now) end, off = function() setGems(group, was) end })
	end
	local function measure(skip)
		for i, e in ipairs(edits) do if i ~= skip then e.on() end end
		local ok, p = pcall(function() return profile(calc()) end)
		for i = #edits, 1, -1 do if i ~= skip then edits[i].off() end end
		if not ok then error(p, 0) end
		return p
	end
	local all = measure()
	local parts = {}
	for i, e in ipairs(edits) do
		local without = #edits > 1 and measure(i) or before
		local d = finish(without, change(without, all, q.weight))
		d.slot, d.group, d.item = e.slot, e.group, e.item and describeItem(e.item) or nil
		t_insert(parts, d)
	end
	return { total = finish(before, change(before, all, q.weight)), before = before, after = all, parts = parts }
end

do -- what can still be done to an item
-- One item in another version: `lines` are its modifiers (a range counts as `share` of the way from the lowest to the highest),
-- `rolls` the same for the values of a unique item, `quality`, `runes` what is in the sockets, as many as there are, `implicit` one more.
local function version(source, v)
	local copy = newItem(source:BuildRaw())
	if v.lines then
		copy.crafted, copy.explicitModLines = false, {}
		for _, l in ipairs(v.lines) do t_insert(copy.explicitModLines, { line = l, range = v.share or 0.5 }) end
	end
	if v.rolls then
		local known
		for _, u in pairs(main.uniqueDB.list) do if u.title == source.title and u.baseName == source.baseName then known = u end end
		local ranged = 0
		for _, l in ipairs(copy.explicitModLines) do
			local text = not l.line:find("%(%-?[%d%.]+%-%-?[%d%.]+%)") and copy:CheckModLineVariant(l) and not l.fractured and strip(l.line)
			for _, k in ipairs(text and known and known.explicitModLines or {}) do
				if known:CheckModLineVariant(k) and k.line:find("%(%-?[%d%.]+%-%-?[%d%.]+%)") and family(k.line) == family(text) then l.line = k.line; break end
			end
			if l.line:find("%(%-?[%d%.]+%-%-?[%d%.]+%)") and copy:CheckModLineVariant(l) and not l.fractured then l.range, ranged = v.rolls, ranged + 1 end
		end
		if ranged == 0 then return nil end
	end
	if v.quality then copy.quality = v.quality end
	if v.runes then
		for i = #copy.sockets + 1, #v.runes do t_insert(copy.sockets, { group = i }) end
		copy.itemSocketCount = #v.runes
		for i, name in ipairs(v.runes) do copy.runes[i] = name end
		copy:UpdateRunes()
	end
	if v.implicit then for _, l in ipairs(v.implicit) do t_insert(copy.implicitModLines, { line = l, range = 0.5, [v.kind] = true }) end end
	copy:BuildAndParseRaw()
	copy:BuildModList()
	return copy
end

-- Several versions of an item, each against the same item with what `base` says.
function commands.variants(q)
	local calc, source = calculator(), newItem(q.raw)
	if not source then error("PoB non riconosce questo item") end
	local function measure(v) local item = version(source, v); return item and profile(output(calc, q.slot, item)) end
	local first, list = measure(q.base or {}), {}
	for i, v in ipairs(q.list) do
		local ok, p = pcall(measure, v)
		list[i] = ok and p and finish(first, change(first, p, q.weight)) or false
	end
	return { list = list }
end

-- What an item takes besides its modifiers: quality, sockets with what goes in them, the implicits of the Exarch and the Eater, the anoint.
function commands.extras(q)
	local calc, source = calculator(), newItem(q.raw)
	if not source then error("PoB non riconosce questo item") end
	local base, frozen = source.base, source.corrupted or source.mirrored
	local out = { quality = source.quality or 0, catalyst = (source.catalyst or 0) > 0 and (source.catalystQuality or 20) or 0, type = source.type, implicits = {},
		bare = source.type == "Amulet" and #(source.enchantModLines or {}) == 0 and not frozen or nil }
	local function measure(v) return profile(output(calc, q.slot, version(source, v))) end
	local start = measure({})
	local count = isPoe2 and source.itemSocketCount or 0
	local most = source.mirrored and 0 or frozen and count or m_max(count, socketsOf(base))
	if most > 0 then
		local runes, used, picks = {}, {}, {}
		for i = 1, most do runes[i] = source.runes[i] or "None"; used[runes[i]] = (used[runes[i]] or 0) + 1 end
		local pool, state = runeSeries(version(source, { runes = runes }), allowedRunes(q.runes)), start
		-- the best one for a socket; only the first time all of them are tried
		local function best(at, few)
			local top, was = nil, runes[at]
			for i, r in ipairs(pool) do
				if (not few or i <= few) and r.rune ~= was and (not r.limit or (used[r.rune] or 0) < r.limit) then
					runes[at] = r.rune
					local ok, p = pcall(measure, { runes = runes })
					local d = ok and change(state, p, q.weight)
					r.gain = d and d.score or -1
					-- one that uncovers a resistance is no improvement
					if d and #d.problems == 0 and (not top or d.score > top.d.score) then top = { rune = r, d = d } end
				end
			end
			runes[at] = was
			t_sort(pool, function(a, b) return (a.gain or -1) > (b.gain or -1) end)
			return top
		end
		local function put(at, top, replaces)
			used[runes[at]], used[top.rune.rune] = (used[runes[at]] or 1) - 1, (used[top.rune.rune] or 0) + 1
			runes[at] = top.rune.rune
			state = top.d.p
			t_insert(picks, { rune = top.rune.rune, text = top.rune.text, replaces = replaces })
		end
		for at = 1, most do
			if runes[at] == "None" then
				local top = best(at, picks[1] and 5)
				if top and top.d.score > 0.05 then put(at, top) end
			end
		end
		out.sockets, out.most = count, most
		if picks[1] then out.fill = { picks = picks, change = finish(start, change(start, state, q.weight)) } end
		-- one already in place comes out only for something clearly better
		local full = state
		picks = {}
		for at = 1, count do
			local was = source.runes[at]
			if was and was ~= "None" then
				local top = best(at, pool[1] and pool[1].gain and 5)
				if top and top.d.score > 1 then put(at, top, was) end
			end
		end
		if picks[1] then out.swap = { picks = picks, change = finish(full, change(full, state, q.weight)) } end
	end
	if not isPoe2 and not frozen and ELDRITCH[source.type] then
		local influenced, has = false, {}
		for _, k in ipairs({ "shaper", "elder", "crusader", "basilisk", "eyrie", "adjudicator" }) do influenced = influenced or source[k] end
		for _, l in ipairs(source.implicitModLines) do has.Exarch, has.Eater = has.Exarch or l.exarch, has.Eater or l.eater end
		for _, s in ipairs(not influenced and modSeries(source, true) or {}) do
			if not AFFIX[s.type] and not has[s.type] then
				local mod = s.mods[tierFor(s, q.tier or 2)]
				local ok, p = pcall(measure, { implicit = { unpack(mod) }, kind = s.type:lower() })
				local d = ok and change(start, p, q.weight)
				local top = out.implicits[1] and out.implicits[1].type == s.type and 1 or out.implicits[2] and out.implicits[2].type == s.type and 2 or #out.implicits + 1
				if d and d.score > 1 and (not out.implicits[top] or d.score > out.implicits[top].change.score) then out.implicits[top] = { type = s.type, text = { unpack(mod) }, change = d } end
			end
		end
		for _, i in ipairs(out.implicits) do finish(start, i.change) end
	end
	return out
end
end

-- What separates this build from another one. `items` are the pieces that differ, `gems` the other build's group for the same skill,
-- `tree` its tree as Path of Building writes it: each is put on this build by itself, then all together, so that the options ticked in the
-- other one do not count. Jewels go with the tree, because the sockets are there. `slots` is each piece alone, `swaps` the supports one by one.
function commands.versus(q)
	local calc, before = calculator()
	local pieces, jewels, spec = {}, {}, nil
	for _, e in ipairs(q.items or {}) do
		local item = build.itemsTab.slots[e.slot] and newItem(e.raw)
		if item then t_insert(e.slot:find("^Jewel") and jewels or pieces, { slot = e.slot, item = item }) end
	end
	if q.tree then
		local d = draftTo({ { act = "import", value = q.tree } }, 1, attributeFor(before))
		if d.done[1] then spec = d.spec end
	end
	local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	local own = group and group.gemList
	local theirs = q.gems and group and rebuiltGems(group, q.gems)
	local function against(from, gear, gems, tree)
		local undo = {}
		local function put(list) for _, e in ipairs(list) do local slot, was = e.slot, itemIn(e.slot); t_insert(undo, function() place(slot, was) end); place(slot, e.item) end end
		if gear then put(pieces) end
		if tree then put(jewels) end
		if gems then setGems(group, gems) end
		if tree and spec then spec.jewels = build.spec.jewels end
		local ok, p = pcall(function() return profile(calc(tree and spec and { spec = spec } or nil)) end)
		if gems then setGems(group, own) end
		for i = #undo, 1, -1 do undo[i]() end
		if not ok then io.stderr:write(tostring(p), "\n") return nil end
		return finish(from, change(from, p, q.weight)), p
	end
	local out = { slots = {}, swaps = {} }
	if #pieces > 0 then out.gear = against(before, true) end
	if theirs then out.gems = against(before, false, theirs) end
	if spec then out.tree = against(before, false, nil, true) end
	out.all = against(before, true, theirs, true)
	for _, e in ipairs(q.items or {}) do
		local item = build.itemsTab.slots[e.slot] and newItem(e.raw)
		local ok, d = pcall(function() return item and testItem(calc, before, e.slot, item, q.weight) end)
		if ok and d then out.slots[e.slot] = finish(before, d) end
	end
	if theirs then
		-- one gem at a time, the change that gives most first: what is lost for each one gained is never obvious
		local function stem(n) return (n:gsub(" [IVX]+$", "")) end
		local function support(x) local e = x.gemData and x.gemData.grantedEffect; return e and e.support end
		local now, state, new, spare = { unpack(own) }, before, {}, {}
		local has, wants = {}, {}
		for _, x in ipairs(own) do has[gemName(x)] = true end
		for _, x in ipairs(theirs) do wants[gemName(x)] = true; if support(x) and x.enabled ~= false and not has[gemName(x)] then t_insert(new, x) end end
		for _, x in ipairs(own) do if support(x) and not wants[gemName(x)] then t_insert(spare, x) end end
		while #new > 0 do
			local best
			for i, x in ipairs(new) do
				-- the next step of a support already there takes its place
				local twin
				for j, o in ipairs(spare) do if stem(gemName(o)) == stem(gemName(x)) then twin = j end end
				for j = twin or 1, twin or m_max(#spare, 1) do
					local old, list = spare[j], {}
					for _, g in ipairs(now) do t_insert(list, g == old and x or g) end
					if not old then t_insert(list, x) end
					local d, p = against(state, false, list)
					if d and (not best or d.score > best.d.score) then best = { d = d, p = p, i = i, j = j, list = list, old = old, new = x } end
				end
			end
			if not best then break end
			best.d.name, best.d.replaces = gemName(best.new), best.old and gemName(best.old) or nil
			t_insert(out.swaps, best.d)
			now, state = best.list, best.p
			table.remove(new, best.i)
			if best.old then table.remove(spare, best.j) end
		end
	end
	return out
end

-- every gem that can be put in a group
function commands.gems()
	local list, seen = {}, {}
	for _, g in pairs(data.gems) do
		local e = g.grantedEffect
		if e and not seen[g.name] and not e.hideFromSideBar and not e.fromItem and not e.fromTree then
			seen[g.name] = true
			t_insert(list, { name = g.name, support = e.support or false, color = e.color, about = e.description and strip(e.description) or nil, level = g.naturalMaxLevel or 20, tags = g.tagString })
		end
	end
	t_sort(list, function(a, b) return a.name < b.name end)
	return { list = list }
end

-- the supports that work with the skills of a group
function commands.fits(q)
	local group, out, seen = build.skillsTab.socketGroupList[q.group], {}, {}
	for _, g in pairs(data.gems) do
		local e = g.grantedEffect
		if e and e.support and not seen[g.name] then
			for _, skill in ipairs(group and group.displaySkillList or {}) do
				if calcLib.canGrantedEffectSupportActiveSkill(e, skill) then seen[g.name] = true; t_insert(out, g.name) break end
			end
		end
	end
	return { list = out }
end

-- the uniques that go in a slot and the text of the item worn there, only to be looked up: nothing is calculated
function commands.catalog(q)
	local list, worn = {}, itemIn(q.slot)
	for _, u in ordered(main.uniqueDB.list, true) do
		if u.base and not (u.source or ""):find("No longer obtainable") and fits(u, q.slot) then
			t_insert(list, { item = describeItem(u), raw = u:BuildRaw() })
		end
	end
	t_sort(list, function(a, b) return a.item.name < b.item.name end)
	return { list = list, worn = worn and worn:BuildRaw() or nil }
end

-- which of these names are uniques, and where they go
function commands.known(q)
	local list, asked = {}, {}
	for _, name in ipairs(q.names) do asked[name] = true end
	for _, u in ordered(main.uniqueDB.list, true) do
		if u.base and asked[u.title] and not SKIP[u.type] and not (u.source or ""):find("No longer obtainable") then
			asked[u.title] = nil
			local slot = u.type == "Jewel" and "Jewel" or u:GetPrimarySlot()
			if slot ~= "Jewel" and not build.itemsTab.slots[slot] then slot = "Weapon 2" end
			t_insert(list, { slot = slot, item = describeItem(u), raw = u:BuildRaw() })
		end
	end
	return { list = list }
end

-- what is worn, and other items given as text, with what matters to craft on them; uniques are left out
function commands.gear(q)
	local function describe(item, slot)
		if not item or not item.base then return nil end
		local mods, influences = {}, {}
		for _, l in ipairs(item.explicitModLines or {}) do
			if item:CheckModLineVariant(l) then
				t_insert(mods, { text = (strip(itemLib.formatModLine(l) or l.line):gsub(" %(Not supported in PoB yet%)", "")), fractured = l.fractured or nil, crafted = l.crafted or nil, desecrated = l.desecrated or nil, side = l.prefix and "Prefix" or l.suffix and "Suffix" or nil })
			end
		end
		for _, k in ipairs({ "shaper", "elder", "crusader", "basilisk", "eyrie", "adjudicator" }) do if item[k] then t_insert(influences, k) end end
		return { slot = slot, item = describeItem(item), mods = mods, influences = influences, corrupted = item.corrupted and true or nil, mirrored = item.mirrored and true or nil, unique = (item.rarity == "UNIQUE" or item.rarity == "RELIC") or nil, raw = item:BuildRaw() }
	end
	local worn, list = {}, {}
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		if (slotShown(slot) or arms.spare(slot.slotName)) and not slot.nodeId and not slot.slotName:find("Socket") then
			local d = describe(build.itemsTab.items[slot.selItemId], slot.slotName)
			if d then t_insert(worn, d) end
		end
	end
	for i, raw in ipairs(q.list or {}) do list[i] = describe(newItem(raw)) or false end
	return { worn = worn, list = list }
end

-- everything a build wears with the text of each piece; `other`: in the weapon set the main skill does not use
function commands.worn()
	local items = {}
	for _, slot in ipairs(build.itemsTab.orderedSlots) do
		local other = arms.spare(slot.slotName) or nil
		local item = (slotShown(slot) or other) and build.itemsTab.items[slot.selItemId]
		if item and item.base then t_insert(items, { slot = slot.slotName, item = describeItem(item), type = item.base.type, raw = item:BuildRaw(), other = other, node = slot.nodeId }) end
	end
	return { items = items }
end

-- somebody else's build: what it is and everything it wears, ready to be tried on another one
function commands.study(q)
	local s = commands.load(q)
	local items = {}
	for _, x in ipairs(commands.worn().items) do
		-- the set in use is called the first one, whichever it is
		if not x.slot:find("Flask") and not x.slot:find("Charm") then x.slot, x.other, x.node = arms.role(x.slot), nil, nil; t_insert(items, x) end
	end
	local gems = {}
	for _, g in ipairs(s.groups) do
		if g.on then for _, x in ipairs(g.gems) do if x.on then t_insert(gems, { name = x.name, support = x.support, main = g.index == s.mainGroup or nil }) end end end
	end
	current = nil
	return { class = s.class, ascendancy = s.ascendancy, level = s.level, skill = s.skill, profile = { DPS = s.profile.DPS, TotalEHP = s.profile.TotalEHP }, items = items, gems = gems }
end

-- everything the crafting page needs: bases, modifiers with weights, essences, bench
function commands.craftdata()
	local list, mods = {}, {}
	for name, b in pairs(bases) do
		if b.tags then
			local tags = {}
			for t, on in pairs(b.tags) do if on then t_insert(tags, t) end end
			local implicit = {}
			for l in (b.implicit or ""):gmatch("[^\n]+") do t_insert(implicit, strip(l)) end
			t_insert(list, { name = name, type = b.type, subType = b.subType, level = b.req and b.req.level or 0, tags = tags, influence = b.influenceTags, implicit = implicit, quality = (b.weapon or b.armour) and true or false })
		end
	end
	local sources = isPoe2 and { Item = data.itemMods.Item, Jewel = data.itemMods.Jewel, Desecrated = data.itemMods.Desecrated, Bloodmarked = data.itemMods.Bloodmarked }
		or { Item = data.itemMods.Explicit, Delve = data.itemMods.Delve, Jewel = data.itemMods.Jewel, JewelAbyss = data.itemMods.JewelAbyss, Veiled = data.veiledMods }
	for source, modList in pairs(sources) do
		for id, m in pairs(modList) do
			if m.type == "Prefix" or m.type == "Suffix" then
				local text = {}
				for _, l in ipairs(m) do t_insert(text, strip(l)) end
				t_insert(mods, { id = id, source = source, type = m.type, affix = m.affix, text = text, level = m.level, group = m.group, stats = table.concat(m.statOrder or {}, ","),
					keys = m.weightKey, weights = m.weightVal, mulKeys = m.weightMultiplierKey, muls = m.weightMultiplierVal, tags = m.modTags })
			end
		end
	end
	local essences = {}
	for id, e in pairs(data.essences) do t_insert(essences, { name = e.name, tier = e.tier or e.tierLevel, mods = e.mods }) end
	local bench = {}
	for _, m in ipairs(data.masterMods or {}) do
		local types, text = {}, {}
		for t in pairs(m.types or {}) do t_insert(types, t) end
		for _, l in ipairs(m) do t_insert(text, strip(l)) end
		t_insert(bench, { type = m.type, text = text, group = m.group, level = m.level, types = types })
	end
	local emotions = {}
	for _, e in pairs(data.emotions or {}) do t_insert(emotions, { name = e.name, mods = e.mods }) end
	return { bases = list, mods = mods, essences = essences, bench = bench, emotions = emotions }
end

---------------------------------------------------------------- loop

-- what suggests; the rest measures what the player has chosen
local SEARCHES = { bis = true, path = true, rare = true, uniques = true, bases = true, nodes = true, anoints = true, supports = true }
answer({ ready = true, tree = latestTreeVersion })
for line in io.stdin:lines() do
	local q = json.decode(line)
	if q then
		local command = commands[q.cmd]
		if SEARCHES[q.cmd] then holdCrits(true) end
		local ok, r = xpcall(function()
			if not command then error("comando sconosciuto") end
			-- the rest of the gear can be the target set instead of what is worn
			meta, heed, quick, judge.has = q.meta, true, false, nil
			FULL.res = (q.cmd == "bis" or q.cmd == "path") and CAP.set or CAP.item
			for _, e in ipairs(q.wear or {}) do if e.slot ~= q.slot then place(e.slot, newItem(e.raw)) end end
			return command(q)
		end, function(e) io.stderr:write(debug.traceback(tostring(e)), "\n"); return (tostring(e):gsub("^[^:]*:%d+: ", "")) end)
		covered(false)
		holdCrits(false)
		if current then undress() end
		answer(ok and { id = q.id, ok = r } or { id = q.id, error = r })
	end
end
