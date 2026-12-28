import { useState, useRef, useCallback, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ProjectIntelligencePage from './ProjectIntelligencePage.jsx'
import { motion, AnimatePresence } from 'framer-motion'
import { submitAudit } from '../../api/index.js'
import { 
  UploadCloud, FileCode, Binary, Cpu, Layers, Brain, Award, FolderArchive, Trash2, CheckCircle2, AlertOctagon, UserCheck
} from 'lucide-react'

const AUDIT_STAGES = [
  { id: 'upload',     label: 'Uploading & Verifying Source', icon: <UploadCloud className="w-6 h-6" />, pct: 10 },
  { id: 'extract',    label: 'Extracting & Scanning Files',  icon: <FileCode className="w-6 h-6" />, pct: 25 },
  { id: 'intake',     label: 'AST Lexical Intake Classification', icon: <Binary className="w-6 h-6" />, pct: 40 },
  { id: 'structural', label: 'Structural AST Analysis',      icon: <Layers className="w-6 h-6" />, pct: 60 },
  { id: 'forensics',  label: 'Security, Tests & Forensics',  icon: <Cpu className="w-6 h-6" />, pct: 78 },
  { id: 'xai',        label: 'Gemini XAI & Viva Synthesis',  icon: <Brain className="w-6 h-6" />, pct: 92 },
  { id: 'scoring',    label: 'Scoring & Ed25519 Signing',    icon: <Award className="w-6 h-6" />, pct: 96 },
  { id: 'complete',   label: 'Audit Complete',               icon: <CheckCircle2 className="w-6 h-6 text-green-500" />, pct: 100 },
]

export default function UploadPage() {
  const [search] = useSearchParams()
  return import.meta.env.DEV && search.get('mode') === 'legacy' ? <LegacyUploadPage /> : <ProjectIntelligencePage />
}

function LegacyUploadPage() {
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const stageTimerRef = useRef(null)
  const [file, setFile] = useState(null)
  const [gitUrl, setGitUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [stageIndex, setStageIndex] = useState(0)
  const [error, setError] = useState('')
  const [candidateName, setCandidateName] = useState('')
  const [candidateRegNo, setCandidateRegNo] = useState('')
  const [candidateEmail, setCandidateEmail] = useState('')

  useEffect(() => {
    return () => {
      if (stageTimerRef.current) clearInterval(stageTimerRef.current)
    }
  }, [])

  const handleFileDrop = useCallback((e) => {
    e.preventDefault()
    setDragging(false)
    const dropped = e.dataTransfer?.files?.[0] || e.target.files?.[0]
    if (!dropped) return
    if (!/\.zip$/i.test(dropped.name)) {
      if (fileRef.current) fileRef.current.value = ''
      setError('Only .zip archives are supported.')
      return
    }
    if (dropped.size > 50 * 1024 * 1024) {
      if (fileRef.current) fileRef.current.value = ''
      setError('Archive exceeds the 50 MB upload limit.')
      return
    }
    setGitUrl('')
    setFile(dropped)
    setError('')
  }, [])

  const simulateStages = useCallback(() => {
    if (stageTimerRef.current) clearInterval(stageTimerRef.current)
    let idx = 1
    stageTimerRef.current = setInterval(() => {
      setStageIndex(idx)
      if (idx >= AUDIT_STAGES.length - 1) {
        clearInterval(stageTimerRef.current)
        stageTimerRef.current = null
      }
      idx++
    }, 1800)
    return stageTimerRef.current
  }, [])

  const cleanTarget = gitUrl.trim() || file

  const handleSubmit = async () => {
    if (!cleanTarget) return
    setUploading(true)
    setError('')
    setStageIndex(0)

    try {
      simulateStages()
      const { data } = await submitAudit(cleanTarget, undefined, {
        candidateName,
        candidateRegNo,
        candidateEmail,
      })
      if (stageTimerRef.current) {
        clearInterval(stageTimerRef.current)
        stageTimerRef.current = null
      }
      setStageIndex(AUDIT_STAGES.length - 1)
      setTimeout(() => navigate(`/dashboard?reportId=${data.reportId || data.report?._id}`), 1200)
    } catch (err) {
      if (stageTimerRef.current) {
        clearInterval(stageTimerRef.current)
        stageTimerRef.current = null
      }
      if (fileRef.current) fileRef.current.value = ''
      setUploading(false)
      setStageIndex(0)
      setError(err.response?.data?.message || 'Audit failed. Please try again.')
    }
  }

  const currentStage = AUDIT_STAGES[stageIndex]

  return (
    <div className="min-h-[calc(100vh-80px)] w-full flex flex-col items-center font-sans">
      <div className="w-full max-w-4xl pt-8 pb-20">
        
        <div className="text-center mb-10">
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#fafafa] tracking-tight mb-2">New Code &amp; Viva Audit</h1>
          <p className="text-xs sm:text-sm text-[#a1a1aa]">Upload your MERN / MEAN full-stack JavaScript project as a .zip archive or provide a public Git URL.</p>
        </div>

        {!uploading ? (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
            
            {/* Git URL Input */}
            <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 shadow-sm">
              <h3 className="text-sm font-semibold text-white tracking-tight mb-4 flex items-center gap-2">
                <Binary className="w-4 h-4 text-slate-400" /> Remote Repository Analysis
              </h3>
              <div className="flex flex-col sm:flex-row gap-4">
                <input 
                  type="text" 
                  value={gitUrl}
                  placeholder="https://github.com/user/repo.git" 
                  className="flex-1 bg-[#27272a] border border-[#3f3f46] rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#52525b] transition-colors"
                  onChange={(e) => {
                    setGitUrl(e.target.value)
                    if (e.target.value.trim()) {
                      setFile(null)
                      if (fileRef.current) fileRef.current.value = ''
                    }
                    setError('')
                  }}
                  disabled={Boolean(file)}
                />
              </div>
              <p className="text-xs text-slate-500 mt-2">Use a public GitHub repository URL.</p>
            </div>

            <div className="flex items-center gap-4 my-2">
              <div className="flex-1 h-px bg-[#27272a]" />
              <span className="text-xs text-slate-500 font-medium uppercase tracking-widest">OR</span>
              <div className="flex-1 h-px bg-[#27272a]" />
            </div>

            {/* High-Tech Drag & Drop HUD */}
            <div
              id="upload-dropzone"
              onClick={() => {
                if (gitUrl.trim().length > 0) return
                !file && fileRef.current?.click()
              }}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleFileDrop}
              className={`relative overflow-hidden w-full min-h-[260px] flex flex-col items-center justify-center p-8 rounded-xl transition-all duration-300 ${
                dragging 
                  ? 'bg-[#27272a] border-2 border-dashed border-white' 
                  : file
                    ? 'bg-[#18181b] border border-[#27272a]'
                    : 'bg-[#18181b] border-2 border-dashed border-[#3f3f46] hover:border-[#52525b] hover:bg-[#27272a] cursor-pointer'
              } ${gitUrl.trim().length > 0 ? 'opacity-50 pointer-events-none' : ''}`}
            >
              <input
                id="upload-file-input"
                ref={fileRef}
                type="file"
                accept=".zip"
                className="hidden"
                onChange={handleFileDrop}
              />
              
              <AnimatePresence mode="wait">
                {file ? (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }} 
                    animate={{ opacity: 1, scale: 1 }} 
                    exit={{ opacity: 0 }}
                    className="w-full max-w-sm bg-[#27272a] border border-[#3f3f46] rounded-lg p-5 shadow-sm relative"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 bg-[#3f3f46] border border-[#52525b] rounded-lg flex items-center justify-center shrink-0">
                        <FolderArchive className="w-5 h-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-white truncate mb-0.5">{file.name}</div>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-slate-400">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Remove uploaded archive"
                        onClick={(e) => {
                          e.stopPropagation()
                          setFile(null)
                          if (fileRef.current) fileRef.current.value = ''
                        }}
                        className="p-2 text-slate-400 hover:bg-[#3f3f46] hover:text-white rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div 
                    initial={{ opacity: 0 }} 
                    animate={{ opacity: 1 }} 
                    exit={{ opacity: 0 }}
                    className="flex flex-col items-center text-center"
                  >
                    <div className="w-12 h-12 bg-[#27272a] border border-[#3f3f46] rounded-full flex items-center justify-center mb-4">
                      <UploadCloud className={`w-6 h-6 ${dragging ? 'text-white' : 'text-slate-400'}`} />
                    </div>
                    <div className="text-sm font-medium text-white mb-1">Drop your .zip archive here</div>
                    <div className="text-xs text-slate-400 mb-4">or click to browse — max 50MB</div>
                    <div className="px-3 py-1.5 bg-[#27272a] border border-[#3f3f46] rounded text-[10px] font-medium text-slate-300 uppercase tracking-widest">Supported: MERN / MEAN / Node.js</div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {error && (
              <motion.div initial={{ opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }} className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg flex items-center gap-2 text-sm text-red-400 font-medium">
                <AlertOctagon className="w-4 h-4 shrink-0" /> {error}
              </motion.div>
            )}

            {/* Ingestion Rules Blueprint Card */}
            <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6">
              <h3 className="text-sm font-semibold text-white tracking-tight mb-4">Ingestion Guidelines</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-300 border-b border-[#27272a] pb-2">
                    <CheckCircle2 className="w-4 h-4 text-slate-400" /> What to Include
                  </div>
                  <ul className="space-y-2">
                    {[
                      'Express.js server entry file (server.js / app.js)',
                      'All route handlers and controllers',
                      'Mongoose models / DB schemas',
                      'Middleware logic files',
                      'package.json for dependency audit'
                    ].map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-400">
                        <span className="text-slate-500">→</span> <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-300 border-b border-[#27272a] pb-2">
                    <AlertOctagon className="w-4 h-4 text-slate-400" /> What to Exclude
                  </div>
                  <ul className="space-y-2">
                    {[
                      'node_modules/ (Auto-excluded)',
                      'Binary media, images & compiled assets',
                      '.env files containing live secrets',
                      'dist/ or build/ compiled directories'
                    ].map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-400">
                        <span className="text-slate-500">✕</span> <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* Candidate Metadata Tagging (Optional) */}
            <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h3 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#6366f1]" /> Student / Candidate Details (Optional)
                </h3>
                <span className="text-[11px] font-mono text-[#71717a]">Displayed in Queue &amp; A4 Dossier</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                    Student / Candidate Name
                  </label>
                  <input
                    id="candidate-name-input"
                    type="text"
                    placeholder="e.g., Ali Raza"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#6366f1] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                    Registration / Roll No.
                  </label>
                  <input
                    id="candidate-regno-input"
                    type="text"
                    placeholder="e.g., SP23-BCS-031"
                    value={candidateRegNo}
                    onChange={(e) => setCandidateRegNo(e.target.value)}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#6366f1] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                    Student Git Email (optional — for commit verification)
                  </label>
                  <input
                    id="candidate-email-input"
                    type="email"
                    placeholder="e.g., ali@student.edu.pk"
                    value={candidateEmail}
                    onChange={(e) => setCandidateEmail(e.target.value)}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#6366f1] transition-colors"
                  />
                </div>
              </div>
            </div>

            <motion.button
              whileHover={cleanTarget ? { scale: 1.01 } : {}}
              whileTap={cleanTarget ? { scale: 0.99 } : {}}
              onClick={handleSubmit}
              disabled={!cleanTarget}
              className={`w-full py-3.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                cleanTarget
                  ? 'bg-[#6366f1] text-white hover:bg-[#4f46e5]'
                  : 'bg-[#18181b] text-slate-500 cursor-not-allowed border border-[#27272a]'
              }`}
            >
              <Cpu className="w-4 h-4" /> Start Forensic Audit
            </motion.button>
          </motion.div>
        ) : (
          /* Animated Real-Time Audit Progress HUD */
          <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="flex justify-center w-full mt-8">
            <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-8 w-full max-w-xl shadow-sm relative overflow-hidden">
              
              <div className="relative z-10 flex flex-col items-center text-center">
                <motion.div 
                  key={currentStage.id}
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="w-16 h-16 rounded-xl bg-[#27272a] border border-[#3f3f46] flex items-center justify-center text-white mb-4"
                >
                  {currentStage.icon}
                </motion.div>
                
                <h2 className="text-lg font-semibold text-white tracking-tight mb-1">{currentStage.label}</h2>
                <p className="text-xs text-slate-400 mb-8">Analyzing Target: <span className="font-medium text-white">{gitUrl.trim() || file?.name}</span></p>

                {/* Overall progress bar */}
                <div className="w-full mb-8">
                  <div className="h-1.5 w-full bg-[#27272a] rounded-full overflow-hidden">
                    <motion.div
                      className="h-full bg-white rounded-full"
                      initial={{ width: 0 }}
                      animate={{ width: `${currentStage.pct}%` }}
                      transition={{ duration: 0.5 }}
                    />
                  </div>
                  <div className="flex justify-between mt-2 text-xs font-medium text-slate-400">
                    <span className="animate-pulse">Processing Sequence...</span>
                    <span>{currentStage.pct}%</span>
                  </div>
                </div>

                {/* Stage list feed */}
                <div className="w-full space-y-2 bg-[#09090b] p-4 rounded-lg border border-[#27272a]">
                  {AUDIT_STAGES.map((s, i) => {
                    const isPast = i < stageIndex;
                    const isActive = i === stageIndex;
                    const isFuture = i > stageIndex;
                    
                    return (
                      <div key={s.id} className="flex items-center gap-3 text-left">
                        <div className="w-4 flex justify-center shrink-0">
                          {isPast && <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />}
                          {isActive && <div className="w-2.5 h-2.5 rounded-full border-2 border-white border-t-transparent animate-spin" />}
                          {isFuture && <div className="w-1.5 h-1.5 rounded-full bg-[#27272a]" />}
                        </div>
                        <span className={`text-xs font-medium transition-colors ${
                          isPast ? 'text-slate-500' : isActive ? 'text-white' : 'text-slate-600'
                        }`}>
                          {s.label}
                        </span>
                      </div>
                    )
                  })}
                </div>

              </div>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  )
}
