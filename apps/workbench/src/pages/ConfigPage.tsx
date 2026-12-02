import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Save,
  Loader2,
  Key,
  Link2,
  Cpu,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Zap,
  ShieldCheck,
  Edit3,
} from 'lucide-react'
import {
  configService,
  type ProviderConnection,
  type RoleSlotAssignments,
  type PreflightCheckItem,
  type ProviderKind,
} from '@/services/config'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'

export function ConfigPage() {
  const qc = useQueryClient()
  const { data: cfg, isLoading } = useQuery({
    queryKey: queryKeys.configV2,
    queryFn: configService.getV2,
  })

  const [slots, setSlots] = useState<RoleSlotAssignments | null>(null)
  const [editingConn, setEditingConn] = useState<ProviderConnection | null>(null)
  const [isNewConn, setIsNewConn] = useState(false)
  const [testImageLive, setTestImageLive] = useState(false)
  const [preflightResults, setPreflightResults] = useState<Record<string, PreflightCheckItem>>({})

  useEffect(() => {
    if (cfg?.roleSlots) {
      setSlots(cfg.roleSlots)
    }
  }, [cfg])

  const saveSlotsMutation = useMutation({
    mutationFn: (next: RoleSlotAssignments) => configService.saveSlots(next),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.configV2 })
      toast.success('三大模型槽位绑定已保存并生效')
    },
  })

  const saveConnMutation = useMutation({
    mutationFn: (conn: ProviderConnection) => configService.saveConnection(conn),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.configV2 })
      setEditingConn(null)
      setIsNewConn(false)
      toast.success('连接配置已保存')
    },
  })

  const deleteConnMutation = useMutation({
    mutationFn: (id: string) => configService.deleteConnection(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.configV2 })
      toast.success('已删除连接')
    },
  })

  const preflightMutation = useMutation({
    mutationFn: (payload: { scope?: 'all' | 'textDirector' | 'textFast' | 'imageCloud'; connectionId?: string; testImageLive?: boolean }) =>
      configService.runPreflight(payload),
    onSuccess: (res, vars) => {
      setPreflightResults((prev) => ({ ...prev, ...res.checks }))
      if (vars.connectionId) {
        const item = res.checks[vars.connectionId]
        if (item?.ok) toast.success(item.message)
        else toast.error(item?.message ?? '连接检测失败')
      } else if (res.ok) {
        toast.success('全链路预检全部通过！')
      } else {
        toast.error('部分槽位预检未通过，请查看详情')
      }
    },
  })

  if (isLoading || !cfg || !slots) {
    return (
      <div className="p-10 flex justify-center">
        <Loader2 className="animate-spin text-sakura w-6 h-6" />
      </div>
    )
  }

  const textConnections = cfg.connections.filter((c) => c.category === 'text')
  const imageConnections = cfg.connections.filter((c) => c.category === 'image')

  const applyPreset = (mode: 'cloud' | 'hybrid' | 'local') => {
    const cloudText =
      textConnections.find((c) => c.providerKind === 'openai-compatible') ?? textConnections[0]
    const localSft = textConnections.find((c) => c.providerKind === 'local-sft')
    const ollama = textConnections.find((c) => c.providerKind === 'ollama')
    const cloudImg = imageConnections[0]

    if (!cloudText || !cloudImg) {
      toast.error('请先在连接池至少配置一条文本连接与一条云端生图连接')
      return
    }

    if (mode === 'cloud') {
      const next: RoleSlotAssignments = {
        textDirector: { connectionId: cloudText.id, model: cloudText.defaultModel },
        textFast: { connectionId: cloudText.id, model: cloudText.defaultModel },
        imageCloud: { connectionId: cloudImg.id, model: cloudImg.defaultModel },
      }
      setSlots(next)
      saveSlotsMutation.mutate(next)
      return
    }

    if (mode === 'hybrid') {
      const fastTarget = localSft ?? ollama
      if (!fastTarget) {
        toast.error('连接池中没有本地 SFT 或 Ollama 连接')
        return
      }
      const next: RoleSlotAssignments = {
        textDirector: { connectionId: cloudText.id, model: cloudText.defaultModel },
        textFast: { connectionId: fastTarget.id, model: fastTarget.defaultModel },
        imageCloud: { connectionId: cloudImg.id, model: cloudImg.defaultModel },
      }
      setSlots(next)
      saveSlotsMutation.mutate(next)
      return
    }

    // local draft
    const localDir = ollama ?? localSft
    const localFast = localSft ?? ollama
    if (!localDir || !localFast) {
      toast.error('请先配置本地 SFT 或 Ollama 连接')
      return
    }
    const next: RoleSlotAssignments = {
      textDirector: { connectionId: localDir.id, model: localDir.defaultModel },
      textFast: { connectionId: localFast.id, model: localFast.defaultModel },
      imageCloud: { connectionId: cloudImg.id, model: cloudImg.defaultModel },
    }
    setSlots(next)
    saveSlotsMutation.mutate(next)
  }

  const startCreateConnection = (category: 'text' | 'image') => {
    const defaultKind: ProviderKind = category === 'image' ? 'siliconflow-image' : 'openai-compatible'
    const catalogImg = cfg.catalog.imageProviders.find((i) => i.providerKind === defaultKind)
    setEditingConn({
      id: `${category}_${Date.now().toString(36)}`,
      name: category === 'image' ? '新云端生图源' : '新文本模型源',
      category,
      providerKind: defaultKind,
      baseUrl: category === 'image' ? (catalogImg?.defaultBaseUrl ?? 'https://api.openai.com/v1') : 'https://api.openai.com/v1',
      apiKey: '',
      defaultModel: category === 'image' ? (catalogImg?.defaultModel ?? 'gpt-image-1') : 'deepseek-chat',
      enabled: true,
    })
    setIsNewConn(true)
  }

  const handleKindChange = (kind: ProviderKind) => {
    if (!editingConn) return
    const imgPreset = cfg.catalog.imageProviders.find((p) => p.providerKind === kind)
    if (imgPreset) {
      setEditingConn({
        ...editingConn,
        providerKind: kind,
        baseUrl: imgPreset.defaultBaseUrl,
        defaultModel: imgPreset.defaultModel,
      })
      return
    }
    const textDefaults: Record<string, { baseUrl: string; model: string }> = {
      'openai-compatible': { baseUrl: 'https://api.openai.com/v1', model: 'deepseek-chat' },
      'local-sft': { baseUrl: 'http://127.0.0.1:8000/v1', model: 'qwen3-8b-sft' },
      ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' },
    }
    const d = textDefaults[kind]
    setEditingConn({
      ...editingConn,
      providerKind: kind,
      ...(d ? { baseUrl: d.baseUrl, defaultModel: d.model } : {}),
    })
  }

  const renderSlotCard = (
    slotKey: keyof RoleSlotAssignments,
    title: string,
    desc: string,
    pool: ProviderConnection[],
  ) => {
    const assign = slots[slotKey]
    const check = preflightResults[slotKey]
    const activeConn = cfg.connections.find((c) => c.id === assign.connectionId)
    const imgCaps =
      slotKey === 'imageCloud' && activeConn
        ? cfg.catalog.imageProviders.find((i) => i.providerKind === activeConn.providerKind)?.capabilities
        : undefined

    return (
      <div className="border border-border rounded-2xl p-4 bg-card shadow-card space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-deep-purple">{title}</h3>
            <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
          </div>
          {check && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                check.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
              }`}
            >
              {check.ok ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
              {check.ok ? `${check.latencyMs}ms` : '未通过'}
            </span>
          )}
        </div>

        <div className="space-y-2">
          <label className="block text-[11px] text-muted-foreground">选择连接源</label>
          <select
            value={assign.connectionId}
            onChange={(e) => {
              const nextConn = pool.find((c) => c.id === e.target.value)
              setSlots({
                ...slots,
                [slotKey]: {
                  connectionId: e.target.value,
                  model: nextConn?.defaultModel ?? assign.model,
                },
              })
            }}
            className="input w-full"
          >
            {pool.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.providerKind})
              </option>
            ))}
          </select>

          <label className="block text-[11px] text-muted-foreground pt-1">覆盖模型名称 (可留空沿用连接默认)</label>
          <input
            value={assign.model}
            onChange={(e) =>
              setSlots({
                ...slots,
                [slotKey]: { ...assign, model: e.target.value },
              })
            }
            placeholder={activeConn?.defaultModel || '输入模型名'}
            className="input w-full"
          />
        </div>

        {imgCaps && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <span className="text-[10px] px-2 py-0.5 rounded bg-muted text-muted-foreground">
              横屏背景={imgCaps.aspectRatios.landscape_16_9}
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded bg-muted text-muted-foreground">
              {imgCaps.supportsImageEditRef ? '支持参考图编辑' : '2×2设定图轨道'}
            </span>
            {imgCaps.supportsTransparentBg && (
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                原生透明通道
              </span>
            )}
          </div>
        )}

        {check && (
          <p className={`text-xs leading-snug ${check.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
            {check.message}
          </p>
        )}
      </div>
    )
  }

  const dirConn = cfg.connections.find((c) => c.id === slots.textDirector.connectionId)
  const fastConn = cfg.connections.find((c) => c.id === slots.textFast.connectionId)
  const isLocalKind = (kind?: ProviderKind) => kind === 'local-sft' || kind === 'ollama'
  const activePreset: 'cloud' | 'hybrid' | 'local' | 'custom' =
    dirConn && fastConn
      ? !isLocalKind(dirConn.providerKind) && !isLocalKind(fastConn.providerKind)
        ? 'cloud'
        : !isLocalKind(dirConn.providerKind) && isLocalKind(fastConn.providerKind)
          ? 'hybrid'
          : isLocalKind(dirConn.providerKind) && isLocalKind(fastConn.providerKind)
            ? 'local'
            : 'custom'
      : 'custom'

  const presetButtonClass = (preset: 'cloud' | 'hybrid' | 'local') =>
    activePreset === preset
      ? 'px-3 py-1.5 text-xs rounded-xl border border-primary/60 bg-sakura/20 text-deep-purple font-semibold shadow-sm transition-colors cursor-pointer'
      : 'px-3 py-1.5 text-xs rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted hover:text-deep-purple transition-colors cursor-pointer'

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-deep-purple flex items-center gap-2">
            <Cpu className="w-6 h-6 text-primary" />
            模型路由与供应商连接中心
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            文本主脑、高频解析（可选本地 SFT+LoRA）与云端生图完全解耦，自由混搭并支持运行前真实预检
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => applyPreset('cloud')} className={presetButtonClass('cloud')}>
            纯云端零门槛档
          </button>
          <button onClick={() => applyPreset('hybrid')} className={presetButtonClass('hybrid')}>
            云+端混合省流档 (推荐)
          </button>
          <button onClick={() => applyPreset('local')} className={presetButtonClass('local')}>
            纯本地草稿档
          </button>
        </div>
      </div>

      {/* Top Section: Three Independent Role Slots */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-deep-purple">一、三大独立功能槽位</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={testImageLive}
                onChange={(e) => setTestImageLive(e.target.checked)}
                className="rounded border-border"
              />
              预检时真实生成 1 张测试图
            </label>
            <button
              onClick={() =>
                preflightMutation.mutate({ scope: 'all', testImageLive })
              }
              disabled={preflightMutation.isPending}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-primary/40 bg-card text-deep-purple text-sm font-medium hover:bg-sakura/10 disabled:opacity-50"
            >
              {preflightMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-primary" />
              )}
              一键全链路预检
            </button>
            <button
              onClick={() => saveSlotsMutation.mutate(slots)}
              disabled={saveSlotsMutation.isPending}
              className="flex items-center gap-1.5 px-5 py-2 bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl text-sm font-medium hover:shadow-md disabled:opacity-50 cursor-pointer"
            >
              {saveSlotsMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              保存槽位配置
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {renderSlotCard(
            'textDirector',
            '1. 主脑导演槽 (textDirector)',
            '负责全书设定集、整场景导演、视觉提示与忠实度审查',
            textConnections,
          )}
          {renderSlotCard(
            'textFast',
            '2. 高频解析槽 (textFast)',
            '负责单元分类/归因/切分；可切本地冻结 LoRA 零费用省流',
            textConnections,
          )}
          {renderSlotCard(
            'imageCloud',
            '3. 云端生图槽 (imageCloud)',
            '支持 OpenAI / SiliconFlow / 智谱 / Agnes 测试源 / 自定义',
            imageConnections,
          )}
        </div>
      </section>

      {/* Bottom Section: Provider Connections Pool */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-deep-purple">二、供应商连接池</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() => startCreateConnection('text')}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-xl border border-border bg-card hover:bg-muted"
            >
              <Plus className="w-3.5 h-3.5" /> 新建文本连接
            </button>
            <button
              onClick={() => startCreateConnection('image')}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-xl border border-border bg-card hover:bg-muted"
            >
              <Plus className="w-3.5 h-3.5" /> 新建生图连接
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cfg.connections.map((conn) => {
            const check = preflightResults[conn.id]
            return (
              <div
                key={conn.id}
                className="border border-border rounded-2xl p-4 bg-card shadow-card flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {conn.category === 'image' ? (
                        <ImageIcon className="w-4 h-4 text-primary shrink-0" />
                      ) : (
                        <Cpu className="w-4 h-4 text-deep-purple shrink-0" />
                      )}
                      <span className="font-semibold text-sm text-deep-purple truncate">{conn.name}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-muted text-muted-foreground shrink-0">
                      {conn.providerKind}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground font-mono truncate">{conn.baseUrl}</p>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>默认模型: <strong className="text-foreground">{conn.defaultModel || '未填'}</strong></span>
                    <span>Key: {conn.apiKey ? '已配置' : conn.providerKind === 'local-sft' || conn.providerKind === 'ollama' ? '免填' : '未配置'}</span>
                  </div>
                  {check && (
                    <p className={`text-xs ${check.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {check.message} ({check.latencyMs}ms)
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-border/60">
                  <button
                    onClick={() => preflightMutation.mutate({ connectionId: conn.id })}
                    disabled={preflightMutation.isPending}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg bg-sakura/15 text-deep-purple hover:bg-sakura/25"
                  >
                    <Zap className="w-3 h-3" /> 测试连通
                  </button>
                  <button
                    onClick={() => {
                      setEditingConn({ ...conn })
                      setIsNewConn(false)
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-border hover:bg-muted"
                  >
                    <Edit3 className="w-3 h-3" /> 编辑
                  </button>
                  <button
                    onClick={() => {
                      if (confirm(`确认删除连接 "${conn.name}"？`)) {
                        deleteConnMutation.mutate(conn.id)
                      }
                    }}
                    className="ml-auto p-1.5 text-muted-foreground hover:text-destructive rounded-lg hover:bg-destructive/10"
                    title="删除连接"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Edit/Create Modal */}
      {editingConn && (
        <div className="fixed inset-0 z-50 bg-[#1A1836]/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-deep-purple">
              {isNewConn ? '新建供应商连接' : `编辑连接: ${editingConn.name}`}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">连接名称</label>
                <input
                  value={editingConn.name}
                  onChange={(e) => setEditingConn({ ...editingConn, name: e.target.value })}
                  className="input w-full"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">协议 / 供应商类型 (providerKind)</label>
                <select
                  value={editingConn.providerKind}
                  onChange={(e) => handleKindChange(e.target.value as ProviderKind)}
                  className="input w-full"
                >
                  {editingConn.category === 'text'
                    ? cfg.catalog.textProviders.map((p) => (
                        <option key={p.providerKind} value={p.providerKind}>
                          {p.displayName}
                        </option>
                      ))
                    : cfg.catalog.imageProviders.map((p) => (
                        <option key={p.providerKind} value={p.providerKind}>
                          {p.displayName}
                        </option>
                      ))}
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                  <Link2 className="w-3.5 h-3.5" /> Base URL (完整接口根路径，不强行改写后缀)
                </label>
                <input
                  value={editingConn.baseUrl}
                  onChange={(e) => setEditingConn({ ...editingConn, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="input w-full font-mono text-xs"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                  <Key className="w-3.5 h-3.5" /> API Key (本地模型可留空)
                </label>
                <input
                  type="password"
                  value={editingConn.apiKey}
                  onChange={(e) => setEditingConn({ ...editingConn, apiKey: e.target.value })}
                  placeholder="sk-..."
                  className="input w-full"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">默认模型名</label>
                <input
                  value={editingConn.defaultModel}
                  onChange={(e) => setEditingConn({ ...editingConn, defaultModel: e.target.value })}
                  className="input w-full"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border">
              <button
                onClick={() => {
                  setEditingConn(null)
                  setIsNewConn(false)
                }}
                className="px-4 py-2 text-sm border border-border rounded-xl hover:bg-muted"
              >
                取消
              </button>
              <button
                onClick={() => saveConnMutation.mutate(editingConn)}
                disabled={saveConnMutation.isPending}
                className="px-5 py-2 text-sm bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl font-medium disabled:opacity-50 cursor-pointer"
              >
                {saveConnMutation.isPending ? '保存中...' : '保存连接'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
