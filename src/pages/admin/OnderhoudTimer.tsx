import { useEffect, useState, useRef, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import type { PunchCard } from '../../types'
import { ArrowLeft, Play, Square, RotateCcw, Ticket, Clock, CheckCircle, Loader2, PenLine } from 'lucide-react'

// Standaard onderdelen van het maandelijks onderhoud, in vaste volgorde
const MAINTENANCE_PARTS = [
  { key: 'plugins', label: 'Plugins', text: 'diverse plugins bijgewerkt naar de nieuwste versie' },
  { key: 'vertalingen', label: 'Vertalingen', text: 'vertalingen bijgewerkt' },
  { key: 'thema', label: 'Thema', text: 'het thema bijgewerkt' },
  { key: 'wordpress', label: 'WordPress', text: 'WordPress bijgewerkt naar de nieuwste versie' },
] as const
type MaintenanceKey = typeof MAINTENANCE_PARTS[number]['key']

const buildMaintenanceText = (selected: MaintenanceKey[]) => {
  const parts = MAINTENANCE_PARTS.filter((p) => selected.includes(p.key)).map((p) => p.text)
  if (parts.length === 0) return ''
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} en ${parts[parts.length - 1]}`
  return `Maandelijks onderhoud: ${list}. Daarna gecontroleerd of de website goed werkt.`
}

const todayLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function OnderhoudTimer() {
  const { projectId } = useParams()
  const [projectName, setProjectName] = useState('')
  const [cards, setCards] = useState<PunchCard[]>([])
  const [loading, setLoading] = useState(true)

  // Timer state
  const [running, setRunning] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [stopped, setStopped] = useState(false)
  const intervalRef = useRef<number | null>(null)

  // Log state
  const [description, setDescription] = useState('')
  const [suggestedStrips, setSuggestedStrips] = useState(0)
  const [customStrips, setCustomStrips] = useState<number | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [manual, setManual] = useState(false)
  const [workDate, setWorkDate] = useState(todayLocal)
  const [error, setError] = useState('')
  const [maintenance, setMaintenance] = useState<MaintenanceKey[]>([])

  // De knoppen vullen de tekst alleen zolang die niet met de hand is aangepast
  const descriptionIsGenerated = description === buildMaintenanceText(maintenance)

  const toggleMaintenance = (key: MaintenanceKey) => {
    const next = maintenance.includes(key) ? maintenance.filter((k) => k !== key) : [...maintenance, key]
    setMaintenance(next)
    if (descriptionIsGenerated) setDescription(buildMaintenanceText(next))
  }

  const fetchData = useCallback(async () => {
    if (!projectId) return
    const [{ data: project }, { data: cardsData }] = await Promise.all([
      supabase.from('projects').select('name').eq('id', projectId).single(),
      supabase.from('punch_cards').select('*').eq('project_id', projectId).eq('status', 'active').order('number'),
    ])
    if (project) setProjectName(project.name)
    setCards(cardsData || [])
    setLoading(false)
  }, [projectId])

  useEffect(() => { fetchData() }, [fetchData])

  // Timer tick
  useEffect(() => {
    if (running) {
      intervalRef.current = window.setInterval(() => setSeconds(s => s + 1), 1000)
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
  }, [running])

  const totalRemaining = cards.reduce((sum, c) => sum + (c.total_punches - c.used_punches), 0)
  const availableMinutes = totalRemaining * 5

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  }

  const startTimer = () => {
    setRunning(true)
    setStopped(false)
    setConfirmed(false)
    setManual(false)
  }

  // Tijd invoeren zonder timer, bijvoorbeeld voor een grote klus die al gedaan is
  const startManual = () => {
    setRunning(false)
    setStopped(true)
    setConfirmed(false)
    setManual(true)
    setSeconds(0)
    setSuggestedStrips(0)
    setCustomStrips(0)
    setWorkDate(todayLocal())
    setError('')
  }

  const stopTimer = () => {
    setRunning(false)
    setStopped(true)
    const minutes = Math.ceil(seconds / 60)
    const roundedMinutes = Math.ceil(minutes / 5) * 5
    const strips = roundedMinutes / 5
    setSuggestedStrips(strips)
    setCustomStrips(null)
    setWorkDate(todayLocal())
    setError('')
  }

  const resetTimer = () => {
    setRunning(false)
    setStopped(false)
    setConfirmed(false)
    setManual(false)
    setSeconds(0)
    setSuggestedStrips(0)
    setCustomStrips(null)
    setError('')
  }

  const stripsToUse = customStrips ?? suggestedStrips
  const minutesToUse = stripsToUse * 5
  const hoursPart = Math.floor(minutesToUse / 60)
  const minutesPart = minutesToUse % 60
  const shortage = Math.max(0, stripsToUse - totalRemaining)

  // Uren/minuten omzetten naar strips, naar boven afgerond op 5 minuten
  const setDuration = (hours: number, minutes: number) => {
    const total = Math.max(0, (hours || 0) * 60 + (minutes || 0))
    setCustomStrips(Math.ceil(total / 5))
  }

  const formatHM = (min: number) => {
    const h = Math.floor(min / 60)
    const m = min % 60
    if (h === 0) return `${m} min`
    return m === 0 ? `${h} uur` : `${h} uur ${m} min`
  }

  const confirmLog = async () => {
    if (!projectId || stripsToUse <= 0 || shortage > 0) return
    setConfirming(true)
    setError('')

    const workDescription = description.trim() || 'Onderhoudswerkzaamheden'
    // Vandaag: huidige tijd. Andere dag: midden op die dag (lokale tijd).
    const usedAt = workDate === todayLocal()
      ? new Date().toISOString()
      : new Date(`${workDate}T12:00:00`).toISOString()

    // Eén atomaire afschrijving, oudste kaart eerst; bij te weinig saldo wordt niets afgeschreven
    const { error: rpcError } = await supabase.rpc('deduct_punch_card_time', {
      p_project_id: projectId,
      p_strips: stripsToUse,
      p_description: workDescription,
      p_used_at: usedAt,
    })
    if (rpcError) {
      setConfirming(false)
      setError('Afschrijven mislukt: ' + rpcError.message)
      fetchData()
      return
    }

    // Calculate new total remaining after deduction
    const newTotalRemaining = totalRemaining - stripsToUse

    // Email clients
    try {
      const { data: projectClients } = await supabase
        .from('project_clients')
        .select('client:clients(email, name, profile_id)')
        .eq('project_id', projectId)
        .eq('notify_punch_cards', true)

      if (projectClients) {
        const portalUrl = window.location.origin
        const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        const dateStr = new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })

        for (const pc of projectClients) {
          const client = pc.client as unknown as { email: string; name: string; profile_id: string | null }
          if (!client?.email) continue
          // Alleen wie een account heeft, kan in het portaal kijken; anders geen link
          const hasAccount = !!client.profile_id
          const emailHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:520px;margin:32px auto;background:white;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
  <div style="padding:24px 32px;border-bottom:1px solid #e5e7eb;">
    <p style="margin:0;font-size:16px;font-weight:600;color:#111827;">DesignPixels</p>
  </div>
  <div style="padding:32px;">
    <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 16px;">
      Hoi${client.name ? ` ${client.name.split(' ')[0]}` : ''},
    </p>
    <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 20px;">
      Ik heb werkzaamheden uitgevoerd voor ${esc(projectName)}. Hieronder een overzicht.
    </p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
      <tr>
        <td style="color:#6b7280;font-size:14px;padding:8px 0;border-bottom:1px solid #f3f4f6;">Werkzaamheden</td>
        <td style="color:#111827;font-size:14px;font-weight:500;text-align:right;padding:8px 0;border-bottom:1px solid #f3f4f6;">${esc(workDescription)}</td>
      </tr>
      <tr>
        <td style="color:#6b7280;font-size:14px;padding:8px 0;border-bottom:1px solid #f3f4f6;">Gebruikt</td>
        <td style="color:#111827;font-size:14px;font-weight:500;text-align:right;padding:8px 0;border-bottom:1px solid #f3f4f6;">${stripsToUse} strip${stripsToUse !== 1 ? 's' : ''}</td>
      </tr>
      <tr>
        <td style="color:#6b7280;font-size:14px;padding:8px 0;">Resterend tegoed</td>
        <td style="color:#111827;font-size:14px;font-weight:600;text-align:right;padding:8px 0;">${newTotalRemaining} strip${newTotalRemaining !== 1 ? 's' : ''}</td>
      </tr>
    </table>
    <p style="color:#374151;font-size:14px;line-height:1.6;margin:0 0 24px;">
      ${hasAccount
        ? `Je kunt het volledige overzicht van je strippenkaart bekijken in het <a href="${portalUrl}" style="color:#7c3aed;text-decoration:underline;">klantportaal</a>. Inloggen kan zonder wachtwoord: vul je e-mailadres in en kies <strong>Inloggen met een code per mail</strong>.`
        : 'Heb je vragen over deze werkzaamheden of je tegoed? Laat het me gerust weten.'}
    </p>
    <p style="color:#9ca3af;font-size:13px;margin:0;">
      Met vriendelijke groet,<br>DesignPixels
    </p>
  </div>
  <div style="padding:16px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;">
    <p style="color:#9ca3af;font-size:11px;margin:0;text-align:center;">DesignPixels — ${dateStr}</p>
  </div>
</div>
</body></html>`
          const emailText = `Hoi${client.name ? ` ${client.name.split(' ')[0]}` : ''},

Ik heb werkzaamheden uitgevoerd voor ${projectName}. Hieronder een overzicht.

Werkzaamheden: ${workDescription}
Gebruikt: ${stripsToUse} strip${stripsToUse !== 1 ? 's' : ''}
Resterend tegoed: ${newTotalRemaining} strip${newTotalRemaining !== 1 ? 's' : ''}

${hasAccount
  ? `Je kunt het volledige overzicht van je strippenkaart bekijken in het klantportaal: ${portalUrl}
Inloggen kan zonder wachtwoord: vul je e-mailadres in en kies "Inloggen met een code per mail".`
  : 'Heb je vragen over deze werkzaamheden of je tegoed? Laat het me gerust weten.'}

Met vriendelijke groet,
DesignPixels`

          await supabase.functions.invoke('send-test-email', {
            body: {
              to: client.email,
              subject: `Werkzaamheden voor ${projectName} — overzicht strippen`,
              html: emailHtml,
              text: emailText,
            },
          })
        }
      }
    } catch (err) {
      console.error('Error sending punch card email:', err)
    }

    setConfirming(false)
    setConfirmed(true)
    fetchData()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <Link to="/admin/onderhoud" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 transition-colors">
        <ArrowLeft className="w-4 h-4" />
        Terug naar onderhoud
      </Link>

      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Tijd loggen</h1>
        <p className="text-sm text-gray-500 mt-1">{projectName}</p>
      </div>

      {/* Available strips */}
      <div className="flex items-center gap-4">
        <div className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold ${
          totalRemaining > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'
        }`}>
          <Ticket className="w-4 h-4" />
          {totalRemaining} strips beschikbaar
        </div>
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-gray-50 text-gray-600 border border-gray-200">
          <Clock className="w-4 h-4" />
          {availableMinutes} minuten
        </div>
      </div>

      {/* Timer */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-8 text-center">
        <div className="text-6xl font-mono font-bold text-gray-900 mb-8 tabular-nums">
          {formatTime(seconds)}
        </div>

        <div className="flex items-center justify-center gap-3">
          {!running && !stopped && (
            <button onClick={startTimer}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-3 rounded-xl font-medium transition-colors">
              <Play className="w-5 h-5" />
              Start
            </button>
          )}
          {running && (
            <button onClick={stopTimer}
              className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-6 py-3 rounded-xl font-medium transition-colors">
              <Square className="w-5 h-5" />
              Stop
            </button>
          )}
          {(running || stopped) && (
            <button onClick={resetTimer}
              className="flex items-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 px-6 py-3 rounded-xl font-medium transition-colors">
              <RotateCcw className="w-5 h-5" />
              Reset
            </button>
          )}
        </div>

        {!running && !stopped && (
          <button onClick={startManual}
            className="mt-5 inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 transition-colors">
            <PenLine className="w-4 h-4" />
            Tijd handmatig invoeren
          </button>
        )}
      </div>

      {/* Result after stopping */}
      {stopped && !confirmed && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 space-y-5">
          <h3 className="text-base font-bold text-gray-900">Tijd afronden</h3>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Werkzaamheden</label>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-xs text-gray-500 mr-1">Maandelijks onderhoud:</span>
              {MAINTENANCE_PARTS.map((p) => {
                const active = maintenance.includes(p.key)
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => toggleMaintenance(p.key)}
                    aria-pressed={active}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                      active
                        ? 'bg-primary/10 border-primary/30 text-primary'
                        : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
              {maintenance.length > 0 && !descriptionIsGenerated && (
                <button
                  type="button"
                  onClick={() => setDescription(buildMaintenanceText(maintenance))}
                  className="text-xs text-primary hover:text-primary/80 ml-1"
                >
                  Opnieuw invullen
                </button>
              )}
            </div>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary text-sm resize-y"
              placeholder="Beschrijf de uitgevoerde werkzaamheden..."
            />
          </div>

          <div className={`grid gap-4 ${manual ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {!manual && (
              <div className="bg-gray-50 rounded-xl p-4 text-center">
                <p className="text-xs text-gray-400 uppercase tracking-wider mb-1">Werkelijke tijd</p>
                <p className="text-lg font-bold text-gray-900">{formatTime(seconds)}</p>
                <p className="text-xs text-gray-500">{Math.ceil(seconds / 60)} minuten</p>
              </div>
            )}
            <div className="bg-purple-50 rounded-xl p-4 text-center border border-purple-100">
              <p className="text-xs text-purple-400 uppercase tracking-wider mb-1">Af te schrijven</p>
              <p className="text-lg font-bold text-purple-700">{formatHM(minutesToUse)}</p>
              <p className="text-xs text-purple-500">{stripsToUse} strip{stripsToUse !== 1 ? 's' : ''}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-gray-500 mb-1.5">Tijd (uren en minuten)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={hoursPart}
                  onChange={(e) => setDuration(Number(e.target.value), minutesPart)}
                  className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  aria-label="Uren"
                />
                <span className="text-xs text-gray-400">u</span>
                <input
                  type="number"
                  min={0}
                  max={55}
                  step={5}
                  value={minutesPart}
                  onChange={(e) => setDuration(hoursPart, Number(e.target.value))}
                  className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  aria-label="Minuten"
                />
                <span className="text-xs text-gray-400">m</span>
              </div>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1.5">Of: aantal strips</label>
              <input
                type="number"
                min={1}
                value={stripsToUse}
                onChange={(e) => setCustomStrips(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              {!manual && suggestedStrips > 0 && stripsToUse !== suggestedStrips && (
                <button type="button" onClick={() => setCustomStrips(null)} className="mt-1 text-xs text-primary hover:text-primary/80">
                  Terug naar voorstel ({suggestedStrips})
                </button>
              )}
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1.5">Datum</label>
              <input
                type="date"
                value={workDate}
                max={todayLocal()}
                onChange={(e) => setWorkDate(e.target.value || todayLocal())}
                className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          {shortage > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-600">
              Niet genoeg strips: er zijn er {totalRemaining} over, je komt er {shortage} tekort ({formatHM(shortage * 5)}).
              Voeg eerst een strippenkaart toe, of schrijf {totalRemaining} strips af en leg de rest vast als werkzaamheid.
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-600">{error}</div>
          )}

          <button
            onClick={confirmLog}
            disabled={confirming || shortage > 0 || stripsToUse <= 0}
            className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 text-white px-6 py-3 rounded-xl font-medium transition-colors disabled:opacity-50"
          >
            {confirming ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle className="w-5 h-5" />}
            {confirming ? 'Bezig met afschrijven...' : `${stripsToUse} strip${stripsToUse !== 1 ? 's' : ''} afschrijven`}
          </button>
        </div>
      )}

      {/* Confirmed */}
      {confirmed && (
        <div className="bg-green-50 border border-green-200 rounded-xl p-6 text-center">
          <CheckCircle className="w-8 h-8 text-green-500 mx-auto mb-3" />
          <h3 className="text-base font-bold text-gray-900 mb-1">Strips afgeschreven</h3>
          <p className="text-sm text-gray-500">De klant kan de gelogde werkzaamheden nu zien op de strippenkaart.</p>
          <button onClick={resetTimer} className="mt-4 text-sm text-primary hover:text-primary/80 font-medium transition-colors">
            Opnieuw loggen
          </button>
        </div>
      )}
    </div>
  )
}
