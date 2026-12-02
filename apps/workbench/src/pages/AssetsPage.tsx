import { useState, useRef, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Image,
  RefreshCw,
  Loader2,
  Pencil,
  Check,
  X,
  ExternalLink,
  Maximize2,
  Upload,
  Sparkles,
} from 'lucide-react'
import { assetService } from '@/services/assets'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'

export function AssetsPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<'bg' | 'character'>('bg')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [cacheBuster, setCacheBuster] = useState<number>(() => Date.now())
  const [lightbox, setLightbox] = useState<{ url: string; label: string } | null>(null)

  const { data: assets, isLoading } = useQuery({
    queryKey: queryKeys.assets(projectId),
    queryFn: () => assetService.list(projectId!),
    enabled: !!projectId,
  })

  const genMutation = useMutation({
    mutationFn: (body: {
      type: string
      assetId: string
      expression?: string
      label?: string
      prompt?: string | null
    }) => assetService.generate(projectId!, body),
    onSuccess: (data) => {
      setBusyKey(null)
      setCacheBuster(Date.now())
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      toast.success(`图像已生成 (${data.provider ?? 'cloud'})`)
    },
    onError: () => {
      setBusyKey(null)
    },
  })

  const uploadMutation = useMutation({
    mutationFn: (body: { type: 'bg' | 'character'; assetId: string; expression?: string; file: File }) =>
      assetService.upload(projectId!, body),
    onSuccess: () => {
      setBusyKey(null)
      setCacheBuster(Date.now())
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      toast.success('本地图片替换成功')
    },
    onError: () => {
      setBusyKey(null)
    },
  })

  const promptMutation = useMutation({
    mutationFn: (body: { type: string; assetId: string; expression?: string; prompt: string | null }) =>
      assetService.updatePrompt(projectId!, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      toast.success('提示词已保存')
    },
  })

  const charSetMutation = useMutation({
    mutationFn: (characterId: string) =>
      assetService.generateCharacterSet(projectId!, { characterId, regenerateAll: true }),
    onSuccess: (data) => {
      setBusyKey(null)
      setCacheBuster(Date.now())
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      const modeLabel =
        data.track === 'A_ref_edit'
          ? '参考图锁脸'
          : data.track === 'B_grid_2x2'
            ? '2×2同脸设定图'
            : '单张立绘'
      if (data.errors.length > 0 && data.generated.length === 0) {
        toast.error(`生成失败: ${data.errors[0]}`)
      } else {
        toast.success(`已完成 ${data.generated.length} 张同脸表情 (${modeLabel})`)
      }
    },
    onError: () => {
      setBusyKey(null)
    },
  })

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">加载美术工坊...</div>

  const bgCount = assets?.backgrounds.length ?? 0
  const charCount = assets?.characters.reduce((s, c) => s + c.expressions.length, 0) ?? 0

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-primary via-sakura-dark to-sakura text-white flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0">
            <Image className="w-5 h-5" />
          </div>
          <div>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide bg-indigo-50 text-primary border border-indigo-200/70 mb-1">
              Asset Pipeline
            </span>
            <h2 className="text-xl font-bold text-deep-purple">立绘与背景工坊</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              支持 2D 日式 Galgame 统一画风生图、同脸多表情批量生成与本地图片拖拽替换
            </p>
          </div>
        </div>
      </div>

      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/85 border border-indigo-200/70 shadow-xs">
        {(['bg', 'character'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === tab
                ? 'bg-gradient-to-r from-primary to-sakura-dark text-white shadow-sm'
                : 'text-muted-foreground hover:text-deep-purple hover:bg-indigo-50/70'
            }`}
          >
            {tab === 'bg' ? `场景背景 (${bgCount})` : `角色立绘 (${charCount})`}
          </button>
        ))}
      </div>

      {activeTab === 'bg' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {assets?.backgrounds.map((bg) => {
            const scenes = assets?.sceneUsage?.backgrounds?.[bg.id] ?? []
            const imgUrl = `${assetService.imageUrl(projectId!, 'bg', bg.file)}?v=${cacheBuster}`
            return (
              <div key={bg.id} className="space-y-1">
                <AssetCard
                  label={bg.label}
                  status={bg.status}
                  prompt={bg.prompt}
                  imageUrl={imgUrl}
                  isBusy={busyKey === `bg:${bg.id}`}
                  onGenerate={(editedPrompt) => {
                    setBusyKey(`bg:${bg.id}`)
                    genMutation.mutate({
                      type: 'bg',
                      assetId: bg.id,
                      label: bg.label,
                      prompt: editedPrompt,
                    })
                  }}
                  onUploadFile={(file) => {
                    setBusyKey(`bg:${bg.id}`)
                    uploadMutation.mutate({ type: 'bg', assetId: bg.id, file })
                  }}
                  onUpdatePrompt={(p) => promptMutation.mutate({ type: 'bg', assetId: bg.id, prompt: p })}
                  onEnlarge={() => setLightbox({ url: imgUrl, label: bg.label })}
                />
                {scenes.length > 0 && (
                  <div className="flex flex-wrap gap-1 px-1">
                    {scenes.slice(0, 4).map((sid: string) => (
                      <button
                        key={sid}
                        onClick={() => navigate(`/projects/${projectId}/director/${sid}`)}
                        className="text-[10px] text-muted-foreground hover:text-deep-purple flex items-center gap-0.5"
                      >
                        <ExternalLink className="w-2.5 h-2.5" /> {sid.split('_').pop()}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
          {bgCount === 0 && (
            <p className="col-span-full text-center py-10 text-muted-foreground">
              请先在「角色与世界观」完成 Pass 0 建档，或运行章节管线自动发现场景背景资源
            </p>
          )}
        </div>
      )}

      {activeTab === 'character' && (
        <div className="space-y-6">
          {assets?.characters.map((char) => {
            const scenes = assets?.sceneUsage?.characters?.[char.id] ?? []
            return (
              <div key={char.id} className="border border-border rounded-2xl p-4 bg-card shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-deep-purple">{char.name || char.id}</h3>
                    <span className="text-xs font-mono text-muted-foreground">{char.id}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    {scenes.length > 0 && (
                      <span className="text-[11px] text-muted-foreground">出场 {scenes.length} 个场景</span>
                    )}
                    <button
                      onClick={() => {
                        setBusyKey(`charset:${char.id}`)
                        charSetMutation.mutate(char.id)
                      }}
                      disabled={busyKey === `charset:${char.id}` || charSetMutation.isPending}
                      title="以 neutral 为基准，通过参考图锁脸 / 2×2 同脸设定图一次生成全套统一画风表情"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-primary to-sakura-dark text-white text-xs font-medium hover:shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {busyKey === `charset:${char.id}` ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> 同脸批量生成中...
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" /> 一键生成同脸全套表情
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {char.expressions.map((expr) => {
                    const key = `char:${char.id}/${expr.expression}`
                    const imgUrl = `${assetService.imageUrl(projectId!, 'char', expr.file)}?v=${cacheBuster}`
                    return (
                      <AssetCard
                        key={expr.expression}
                        label={expr.expression}
                        status={expr.status}
                        prompt={expr.prompt}
                        size="sm"
                        checkerboard
                        imageUrl={imgUrl}
                        isBusy={busyKey === key}
                        onGenerate={(editedPrompt) => {
                          setBusyKey(key)
                          genMutation.mutate({
                            type: 'character',
                            assetId: char.id,
                            expression: expr.expression,
                            label: `${char.name} ${expr.expression}`,
                            prompt: editedPrompt,
                          })
                        }}
                        onUploadFile={(file) => {
                          setBusyKey(key)
                          uploadMutation.mutate({
                            type: 'character',
                            assetId: char.id,
                            expression: expr.expression,
                            file,
                          })
                        }}
                        onUpdatePrompt={(p) =>
                          promptMutation.mutate({
                            type: 'character',
                            assetId: char.id,
                            expression: expr.expression,
                            prompt: p,
                          })
                        }
                        onEnlarge={() =>
                          setLightbox({ url: imgUrl, label: `${char.name} (${expr.expression})` })
                        }
                      />
                    )
                  })}
                </div>
              </div>
            )
          })}
          {charCount === 0 && (
            <p className="text-center py-10 text-muted-foreground">
              请先在「角色与世界观」完成 Pass 0 建档，或运行章节管线自动发现角色立绘资源
            </p>
          )}
        </div>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-50 bg-[#1A1836]/75 backdrop-blur-sm flex items-center justify-center cursor-pointer p-4"
          onClick={() => setLightbox(null)}
        >
          <div className="relative max-w-[90vw] max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <img
              src={lightbox.url}
              alt={lightbox.label}
              className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl bg-checkerboard border border-indigo-200/60"
            />
            <p className="absolute bottom-3 left-3 text-deep-purple text-xs font-semibold bg-white/92 backdrop-blur-md border border-indigo-200/80 px-3 py-1 rounded-full shadow-sm">
              {lightbox.label}
            </p>
            <button
              onClick={() => setLightbox(null)}
              aria-label="关闭大图预览"
              title="关闭大图预览"
              className="absolute top-3 right-3 text-deep-purple bg-white/92 border border-indigo-200/80 rounded-full p-1.5 hover:bg-white shadow-sm cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function AssetCard({
  label,
  status,
  prompt,
  imageUrl,
  isBusy,
  onGenerate,
  onUploadFile,
  onUpdatePrompt,
  onEnlarge,
  size = 'md',
  checkerboard = false,
}: {
  label: string
  status: string
  prompt: string | null
  imageUrl: string
  isBusy: boolean
  onGenerate: (editedPrompt: string | null) => void
  onUploadFile: (file: File) => void
  onUpdatePrompt: (p: string | null) => void
  onEnlarge?: () => void
  size?: 'sm' | 'md'
  checkerboard?: boolean
}) {
  const [imgError, setImgError] = useState(false)
  const [editingPrompt, setEditingPrompt] = useState(false)
  const [promptValue, setPromptValue] = useState(prompt ?? '')
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setImgError(false)
  }, [imageUrl, status])

  const hasImage = (status === 'generated' || status === 'manual') && !imgError

  const savePrompt = () => {
    onUpdatePrompt(promptValue.trim() || null)
    setEditingPrompt(false)
  }

  return (
    <div
      className="border border-border rounded-xl overflow-hidden bg-card shadow-card transition-all hover:shadow-md"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const file = e.dataTransfer.files?.[0]
        if (file && file.type.startsWith('image/')) onUploadFile(file)
      }}
    >
      <div
        className={`relative ${size === 'sm' ? 'h-32' : 'h-36'} ${
          checkerboard ? 'bg-checkerboard' : 'bg-gradient-to-b from-[#EAEFFB] to-[#F4ECFC]'
        } flex items-center justify-center overflow-hidden group cursor-pointer`}
        onClick={() => {
          if (hasImage) onEnlarge?.()
        }}
      >
        {hasImage ? (
          <>
            <img
              key={imageUrl}
              src={imageUrl}
              alt={label}
              className={`w-full h-full ${checkerboard ? 'object-contain' : 'object-cover'}`}
              onError={() => setImgError(true)}
            />
            <div className="absolute inset-0 bg-indigo-950/0 group-hover:bg-indigo-950/20 transition-colors flex items-center justify-center">
              <Maximize2 className="w-5 h-5 text-white drop-shadow opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          </>
        ) : (
          <div className="text-center p-2">
            <Image className={`mx-auto ${size === 'sm' ? 'w-6 h-6' : 'w-8 h-8'} text-indigo-400`} />
            <span className="block text-[11px] text-[#4E4A7A] mt-1 truncate max-w-[120px] font-medium">{label}</span>
          </div>
        )}

        <span
          className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
            status === 'generated'
              ? 'bg-emerald-600/85 text-white'
              : status === 'manual'
                ? 'bg-sky-600/85 text-white'
                : status === 'missing'
                  ? 'bg-rose-600/85 text-white'
                  : 'bg-slate-600/85 text-white'
          }`}
        >
          {status === 'generated'
            ? 'AI 已生成'
            : status === 'manual'
              ? '手动替换'
              : status === 'missing'
                ? '未生成'
                : '占位'}
        </span>
      </div>

      <div className="p-2.5 space-y-1.5">
        <p className="text-xs font-semibold truncate text-foreground">{label}</p>

        {editingPrompt ? (
          <div className="space-y-1">
            <textarea
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder="输入英文视觉提示词..."
              rows={2}
              className="w-full px-2 py-1 text-[11px] border border-border rounded bg-background resize-none"
              autoFocus
            />
            <div className="flex justify-end gap-1">
              <button
                onClick={savePrompt}
                className="px-2 py-0.5 text-[10px] bg-emerald-600 text-white rounded flex items-center gap-0.5"
              >
                <Check className="w-2.5 h-2.5" /> 保存
              </button>
              <button
                onClick={() => setEditingPrompt(false)}
                className="px-2 py-0.5 text-[10px] border border-border rounded"
              >
                取消
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <p className="text-[10px] text-muted-foreground truncate flex-1">
              {promptValue || prompt || '使用默认模板提示词'}
            </p>
            <button
              onClick={() => {
                setPromptValue(promptValue || prompt || '')
                setEditingPrompt(true)
              }}
              className="p-0.5 text-muted-foreground hover:text-deep-purple shrink-0"
              title="编辑提示词"
            >
              <Pencil className="w-3 h-3" />
            </button>
          </div>
        )}

        <div className="flex gap-1.5">
          <button
            onClick={() => onGenerate(promptValue.trim() || prompt || null)}
            disabled={isBusy}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-sakura/15 text-deep-purple rounded-lg text-[11px] font-medium hover:bg-sakura/25 disabled:opacity-50 transition-colors"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" /> 处理中...
              </>
            ) : (
              <>
                <RefreshCw className="w-3 h-3" /> {hasImage ? '重绘' : 'AI 生成'}
              </>
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onUploadFile(f)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="px-2 py-1.5 border border-border rounded-lg text-[11px] text-muted-foreground hover:text-deep-purple hover:bg-muted disabled:opacity-50"
            title="上传本地图片替换"
          >
            <Upload className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  )
}
