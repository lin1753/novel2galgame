import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Lock,
  Unlock,
  Sparkles,
  Users,
  MapPin,
  Save,
  GitMerge,
  Plus,
  Trash2,
  X,
  RefreshCw,
} from 'lucide-react'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'
import { assetService } from '@/services/assets'
import {
  worldBibleApi,
  type WorldBible,
  type CharacterBibleEntry,
  type LocationBibleEntry,
  type CharacterRoleTier,
  type AgeGroup,
  type TimeOfDay,
  type WorldGenre,
  type WorldArtStyleKey,
} from '@/services/worldBible'

const TIER_LABELS: Record<CharacterRoleTier, { label: string; desc: string; badge: string }> = {
  protagonist: { label: '核心主角', desc: '全套表情差分 + 高优先级', badge: 'bg-rose-100 text-rose-700 border-rose-200' },
  main: { label: '主要配角', desc: '多表情立绘差分', badge: 'bg-amber-100 text-amber-800 border-amber-200' },
  supporting: { label: '次要配角', desc: '单张标准 neutral 立绘', badge: 'bg-sky-100 text-sky-700 border-sky-200' },
  cameo: { label: '龙套路人', desc: '仅对话框文字，不占立绘配额', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
}

const AGE_LABELS: Record<AgeGroup, string> = {
  child: '儿童',
  teen: '青少年/学生',
  young_adult: '青年/职场',
  middle_aged: '中年',
  elderly: '年长',
}

const GENRE_LABELS: Record<WorldGenre, string> = {
  modern: '现代都市/言情',
  school: '校园青春',
  ancient: '古风历史',
  xianxia: '仙侠奇幻',
}

const ART_STYLE_LABELS: Record<WorldArtStyleKey, string> = {
  'modern-2d-galgame': '现代 2D 视觉小说赛璐璐',
  'school-2d-galgame': '日系清新校园 Galgame',
  'ancient-2d-galgame': '国风古韵 2D 立绘插画',
}

const TIME_OPTIONS: Array<{ key: TimeOfDay; label: string }> = [
  { key: 'day', label: '白天 (day)' },
  { key: 'sunset', label: '黄昏 (sunset)' },
  { key: 'night', label: '夜晚 (night)' },
]

export function WorldBiblePage() {
  const { projectId = '' } = useParams()
  const qc = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.worldBible(projectId),
    queryFn: () => worldBibleApi.get(projectId),
    enabled: !!projectId,
  })

  const { data: projectAssets } = useQuery({
    queryKey: queryKeys.assets(projectId),
    queryFn: () => assetService.list(projectId),
    enabled: !!projectId,
  })

  const [tab, setTab] = useState<'characters' | 'locations'>('characters')
  const [draft, setDraft] = useState<WorldBible | null>(null)
  const [newAliasMap, setNewAliasMap] = useState<Record<string, string>>({})
  const [mergeTargetMap, setMergeTargetMap] = useState<Record<string, string>>({})
  const [spriteErrors, setSpriteErrors] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (data?.worldBible) {
      setDraft(structuredClone(data.worldBible))
    }
  }, [data?.worldBible])

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: queryKeys.worldBible(projectId) })
    qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
    qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
  }

  const runMutation = useMutation({
    mutationFn: () => worldBibleApi.run(projectId),
    onSuccess: (res) => {
      setDraft(res.worldBible)
      invalidateAll()
      toast.success(res.degraded ? '已完成基础预统计建档（LLM 降级回退）' : 'Pass 0 全书选角与地点建档完成')
    },
    onError: (err: any) => toast.error(err?.message || '全书选角建档失败'),
  })

  const saveMutation = useMutation({
    mutationFn: (nextBible: WorldBible) => worldBibleApi.save(projectId, nextBible),
    onSuccess: (res) => {
      setDraft(res.worldBible)
      invalidateAll()
      toast.success(res.worldBible.lockedByUser ? '设定圣经已保存并锁定' : '设定圣经修改已保存')
    },
    onError: (err: any) => toast.error(err?.message || '保存 WorldBible 失败'),
  })

  const mergeMutation = useMutation({
    mutationFn: ({ sourceId, targetId }: { sourceId: string; targetId: string }) =>
      worldBibleApi.mergeCharacters(projectId, sourceId, targetId),
    onSuccess: (res) => {
      setDraft(res.worldBible)
      invalidateAll()
      toast.success('已完成同人异名合并，别名已保留')
    },
    onError: (err: any) => toast.error(err?.message || '合并角色失败'),
  })

  const updateChar = (cid: string, patch: Partial<CharacterBibleEntry>) => {
    setDraft((prev) => {
      if (!prev || !prev.characters[cid]) return prev
      return {
        ...prev,
        characters: {
          ...prev.characters,
          [cid]: { ...prev.characters[cid]!, ...patch },
        },
      }
    })
  }

  const updateCharSpec = (cid: string, field: keyof NonNullable<CharacterBibleEntry['visualSpec']>, value: string) => {
    setDraft((prev) => {
      if (!prev || !prev.characters[cid]) return prev
      const existingSpec = prev.characters[cid]!.visualSpec ?? {
        hair: '',
        eyes: '',
        faceAndBuild: '',
        defaultOutfit: '',
      }
      return {
        ...prev,
        characters: {
          ...prev.characters,
          [cid]: {
            ...prev.characters[cid]!,
            visualSpec: { ...existingSpec, [field]: value },
          },
        },
      }
    })
  }

  const updateLocation = (locId: string, patch: Partial<LocationBibleEntry>) => {
    setDraft((prev) => {
      if (!prev || !prev.locations[locId]) return prev
      return {
        ...prev,
        locations: {
          ...prev.locations,
          [locId]: { ...prev.locations[locId]!, ...patch },
        },
      }
    })
  }

  const addLocation = () => {
    setDraft((prev) => {
      const base: WorldBible = prev ?? {
        version: '2.0',
        projectId,
        genre: 'modern',
        artStyleKey: 'modern-2d-galgame',
        characters: {},
        locations: {},
        updatedAt: new Date().toISOString(),
      }
      const nextId = `custom_loc_${Object.keys(base.locations).length + 1}`
      return {
        ...base,
        locations: {
          ...base.locations,
          [nextId]: {
            locationId: nextId,
            canonicalName: '新增地点',
            supportedTimes: ['day'],
            visualDescription: '2D anime visual novel interior/exterior background, clean architectural details',
          },
        },
      }
    })
    setTab('locations')
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-muted-foreground gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-primary" />
        <span>加载角色与世界观设定圣经...</span>
      </div>
    )
  }

  const characters = draft ? Object.values(draft.characters) : []
  const locations = draft ? Object.values(draft.locations) : []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-primary via-sakura-dark to-sakura text-white flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0 mt-0.5">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide bg-indigo-50 text-primary border border-indigo-200/70 mb-1">
              Pass 0 · World Bible v2.0
            </span>
            <h1 className="text-xl font-bold text-deep-purple">角色与世界观圣经</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              全书唯一选角台账与标准地点母表——锁定后所有章节统一复用角色 ID、穿搭特征与标准地点
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => runMutation.mutate()}
            disabled={runMutation.isPending}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-indigo-200 text-primary hover:bg-indigo-50 text-xs font-semibold cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {runMutation.isPending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {runMutation.isPending ? '全书选角扫描中...' : '一键 Pass 0 全书选角'}
          </button>
          {draft && (
            <>
              <button
                onClick={() => saveMutation.mutate({ ...draft, lockedByUser: !draft.lockedByUser })}
                disabled={saveMutation.isPending}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer border ${
                  draft.lockedByUser
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                    : 'bg-white border-indigo-200 text-deep-purple hover:bg-indigo-50/50'
                }`}
              >
                {draft.lockedByUser ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                {draft.lockedByUser ? '已锁定设定 (点击解锁)' : '保存并锁定设定'}
              </button>
              <button
                onClick={() => saveMutation.mutate(draft)}
                disabled={saveMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-primary to-sakura-dark text-white text-xs font-semibold hover:shadow-md shadow-sm shadow-indigo-500/20 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                保存修改
              </button>
            </>
          )}
        </div>
      </div>

      {!draft ? (
        <div className="bg-white rounded-2xl border border-border p-10 text-center space-y-3 shadow-card">
          <BookOpen className="w-10 h-10 text-primary mx-auto" />
          <h3 className="text-base font-semibold text-deep-purple">尚未生成 WorldBible v2.0</h3>
          <p className="text-xs text-muted-foreground max-w-lg mx-auto">
            点击右上角「一键 Pass 0 全书选角」，引擎将用 0-token 预统计 + 1~3 次云端归并自动建立唯一角色 ID、合并早晚期异名并收敛全书地点。
          </p>
        </div>
      ) : (
        <>
          {/* Style & Stats Strip */}
          <div className="bg-white rounded-2xl border border-border p-4 flex flex-wrap items-center justify-between gap-4 shadow-card">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <label className="block text-[11px] text-muted-foreground mb-1">作品题材</label>
                <select
                  value={draft.genre}
                  onChange={(e) => setDraft({ ...draft, genre: e.target.value as WorldGenre })}
                  className="input text-xs py-1.5"
                >
                  {Object.entries(GENRE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-muted-foreground mb-1">全书 2D Galgame 画风锁</label>
                <select
                  value={draft.artStyleKey}
                  onChange={(e) => setDraft({ ...draft, artStyleKey: e.target.value as WorldArtStyleKey })}
                  className="input text-xs py-1.5"
                >
                  {Object.entries(ART_STYLE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 bg-muted p-1 rounded-xl border border-border/60">
              <button
                onClick={() => setTab('characters')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  tab === 'characters' ? 'bg-white text-deep-purple shadow-sm' : 'text-muted-foreground hover:text-deep-purple'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                角色圣经 ({characters.length})
              </button>
              <button
                onClick={() => setTab('locations')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  tab === 'locations' ? 'bg-white text-deep-purple shadow-sm' : 'text-muted-foreground hover:text-deep-purple'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                标准地点母表 ({locations.length})
              </button>
            </div>
          </div>

          {!data?.exists && (
            <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
              当前展示为基于历史 <code>character_profiles.json</code> 生成的草稿预览；建议点击右上角「一键 Pass 0 全书选角」或「保存修改」正式生成 <code>world_bible.json</code>。
            </div>
          )}

          {tab === 'characters' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {characters.map((char) => {
                const tierInfo = TIER_LABELS[char.roleTier]
                const assetChar = projectAssets?.characters.find((c) => c.id === char.characterId)
                const readyExpr =
                  assetChar?.expressions.find(
                    (e) => e.expression === 'neutral' && (e.status === 'generated' || e.status === 'manual'),
                  ) ?? assetChar?.expressions.find((e) => e.status === 'generated' || e.status === 'manual')
                const spriteUrl = readyExpr ? assetService.imageUrl(projectId, 'char', readyExpr.file) : null
                const otherChars = characters.filter((c) => c.characterId !== char.characterId)
                const pendingAlias = newAliasMap[char.characterId] ?? ''
                const mergeTarget = mergeTargetMap[char.characterId] ?? (otherChars[0]?.characterId ?? '')

                return (
                  <div key={char.characterId} className="bg-white rounded-2xl border border-border p-4 space-y-3 shadow-card">
                    <div className="flex items-start gap-4">
                      <div className="w-20 h-24 rounded-xl bg-checkerboard border border-border overflow-hidden shrink-0 flex items-center justify-center">
                        {spriteUrl && !spriteErrors[char.characterId] ? (
                          <img
                            src={spriteUrl}
                            alt={char.canonicalName}
                            className="w-full h-full object-contain object-bottom"
                            onError={() => setSpriteErrors((p) => ({ ...p, [char.characterId]: true }))}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-center px-1 gap-1">
                            <span className="w-8 h-8 rounded-full bg-sakura/20 text-sakura-dark text-xs font-bold flex items-center justify-center">
                              {char.canonicalName.slice(0, 1)}
                            </span>
                            <span className="text-[10px] text-muted-foreground leading-tight">
                              {char.roleTier === 'cameo' ? '无立绘' : '待生成'}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              value={char.canonicalName}
                              onChange={(e) => updateChar(char.characterId, { canonicalName: e.target.value })}
                              className="input text-sm font-semibold py-1 px-2 w-32"
                            />
                            <span className="text-[11px] font-mono text-muted-foreground truncate">{char.characterId}</span>
                          </div>
                          <span className={`text-[11px] px-2 py-0.5 rounded-full border ${tierInfo.badge}`}>
                            {tierInfo.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={char.roleTier}
                            onChange={(e) => updateChar(char.characterId, { roleTier: e.target.value as CharacterRoleTier })}
                            className="input text-xs py-1"
                            title={tierInfo.desc}
                          >
                            {Object.entries(TIER_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>{v.label}</option>
                            ))}
                          </select>
                          <select
                            value={char.gender}
                            onChange={(e) => updateChar(char.characterId, { gender: e.target.value as any })}
                            className="input text-xs py-1"
                          >
                            <option value="female">女性</option>
                            <option value="male">男性</option>
                            <option value="unknown">未知</option>
                          </select>
                          <select
                            value={char.ageGroup}
                            onChange={(e) => updateChar(char.characterId, { ageGroup: e.target.value as AgeGroup })}
                            className="input text-xs py-1"
                          >
                            {Object.entries(AGE_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>{v}</option>
                            ))}
                          </select>
                        </div>

                        <input
                          value={char.personaSummary}
                          onChange={(e) => updateChar(char.characterId, { personaSummary: e.target.value })}
                          placeholder="一句话性格与核心关系"
                          className="input w-full text-xs py-1"
                        />
                      </div>
                    </div>

                    {/* Aliases chips */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60">
                      <span className="text-[11px] text-muted-foreground mr-1">别名:</span>
                      {char.aliases.map((al) => (
                        <span
                          key={al}
                          className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-indigo-50 text-primary border border-indigo-200/70 font-medium"
                        >
                          {al}
                          <button
                            onClick={() => updateChar(char.characterId, { aliases: char.aliases.filter((a) => a !== al) })}
                            aria-label={`移除别名 ${al}`}
                            className="hover:text-rose-700 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      <div className="inline-flex items-center gap-1">
                        <input
                          value={pendingAlias}
                          onChange={(e) => setNewAliasMap((m) => ({ ...m, [char.characterId]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && pendingAlias.trim()) {
                              updateChar(char.characterId, {
                                aliases: Array.from(new Set([...char.aliases, pendingAlias.trim()])),
                              })
                              setNewAliasMap((m) => ({ ...m, [char.characterId]: '' }))
                            }
                          }}
                          placeholder="新增别名回车"
                          className="input text-[11px] py-0.5 px-2 w-32"
                        />
                      </div>
                    </div>

                    {/* Visual Spec (required unless cameo) */}
                    {char.roleTier !== 'cameo' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-muted/60 p-2.5 rounded-xl border border-border/50">
                        <div>
                          <label className="text-[10px] text-muted-foreground">发型 (Hair)</label>
                          <input
                            value={char.visualSpec?.hair ?? ''}
                            onChange={(e) => updateCharSpec(char.characterId, 'hair', e.target.value)}
                            className="input w-full text-[11px] py-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-muted-foreground">眼眸 (Eyes)</label>
                          <input
                            value={char.visualSpec?.eyes ?? ''}
                            onChange={(e) => updateCharSpec(char.characterId, 'eyes', e.target.value)}
                            className="input w-full text-[11px] py-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-muted-foreground">面容体型 (Face & Build)</label>
                          <input
                            value={char.visualSpec?.faceAndBuild ?? ''}
                            onChange={(e) => updateCharSpec(char.characterId, 'faceAndBuild', e.target.value)}
                            className="input w-full text-[11px] py-1"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-muted-foreground">常服锁定 (Default Outfit)</label>
                          <input
                            value={char.visualSpec?.defaultOutfit ?? ''}
                            onChange={(e) => updateCharSpec(char.characterId, 'defaultOutfit', e.target.value)}
                            className="input w-full text-[11px] py-1"
                          />
                        </div>
                      </div>
                    )}

                    {/* Merge character control */}
                    {otherChars.length > 0 && (
                      <div className="flex items-center justify-end gap-2 pt-1 text-xs">
                        <span className="text-[11px] text-muted-foreground">若为同人异名，合并进:</span>
                        <select
                          value={mergeTarget}
                          onChange={(e) => setMergeTargetMap((m) => ({ ...m, [char.characterId]: e.target.value }))}
                          className="input text-[11px] py-1 max-w-[160px]"
                        >
                          {otherChars.map((o) => (
                            <option key={o.characterId} value={o.characterId}>
                              {o.canonicalName} ({o.characterId})
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() =>
                            mergeTarget &&
                            mergeMutation.mutate({ sourceId: char.characterId, targetId: mergeTarget })
                          }
                          disabled={mergeMutation.isPending || !mergeTarget}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 text-[11px] cursor-pointer"
                        >
                          <GitMerge className="w-3 h-3" />
                          合并
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {tab === 'locations' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  onClick={addLocation}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sakura/15 text-sakura-dark hover:bg-sakura/25 text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新增标准地点
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {locations.map((loc) => (
                  <div key={loc.locationId} className="bg-white rounded-2xl border border-border p-4 space-y-2.5 shadow-card">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          value={loc.canonicalName}
                          onChange={(e) => updateLocation(loc.locationId, { canonicalName: e.target.value })}
                          className="input text-sm font-semibold py-1 px-2 w-40"
                        />
                        <span className="text-[11px] font-mono text-muted-foreground truncate">{loc.locationId}</span>
                      </div>
                      <button
                        onClick={() =>
                          setDraft((prev) => {
                            if (!prev) return prev
                            const nextLocs = { ...prev.locations }
                            delete nextLocs[loc.locationId]
                            return { ...prev, locations: nextLocs }
                          })
                        }
                        aria-label={`删除地点 ${loc.canonicalName}`}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                        title="删除此地点"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-muted-foreground">支持时段:</span>
                      {TIME_OPTIONS.map((t) => {
                        const checked = loc.supportedTimes.includes(t.key)
                        return (
                          <label key={t.key} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const nextTimes = checked
                                  ? loc.supportedTimes.filter((x) => x !== t.key)
                                  : [...loc.supportedTimes, t.key]
                                updateLocation(loc.locationId, {
                                  supportedTimes: nextTimes.length > 0 ? nextTimes : ['day'],
                                })
                              }}
                            />
                            <span>{t.label}</span>
                          </label>
                        )
                      })}
                    </div>

                    <div>
                      <label className="text-[11px] text-muted-foreground block mb-1">2D 空间环境描述 (英文，不含人物与特定时刻光线)</label>
                      <textarea
                        rows={3}
                        value={loc.visualDescription}
                        onChange={(e) => updateLocation(loc.locationId, { visualDescription: e.target.value })}
                        className="input w-full text-xs leading-relaxed"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
