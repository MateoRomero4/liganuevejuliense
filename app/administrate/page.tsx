'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Database } from '@/types/database.types'
import { getTeamBadgeUrl } from '@/lib/utils'
import Link from 'next/link'

type Competition = 'liga' | 'futsal'

type Team = Database['public']['Tables']['teams']['Row']
type Match = Database['public']['Tables']['matches']['Row']

type MatchWithTeams = Match & {
  home_team: Team | null
  away_team: Team | null
}

const COMPETITIONS: { id: Competition; label: string }[] = [
  { id: 'liga', label: 'Liga' },
  { id: 'futsal', label: 'Futsal' },
]

const STAGE_OPTIONS = [
  { value: 'league', label: 'Liga (Regular)' },
  { value: 'group', label: 'Fase de Zonas' },
  { value: 'playin', label: 'Repechaje' },
  { value: 'quarterfinal', label: 'Cuartos de Final' },
  { value: 'semifinal', label: 'Semifinal' },
  { value: 'third_place', label: '3er y 4to Puesto' },
  { value: 'final', label: 'Final' },
]

export default function AdministrateView() {
  const [competition, setCompetition] = useState<Competition>('liga')
  const [matches, setMatches] = useState<MatchWithTeams[]>([])
  const [teams, setTeams] = useState<Team[]>([])

  const [loading, setLoading] = useState(true)
  const [isFadingOut, setIsFadingOut] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)

  const [currentInstance, setCurrentInstance] = useState<number | string>(1)
  const [availableInstances, setAvailableInstances] = useState<(number | string)[]>([])

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formData, setFormData] = useState<Record<string, any>>({})

  const videoRef = useRef<HTMLVideoElement | null>(null)

  const loadData = useCallback(async (comp: Competition) => {
    setLoading(true)
    setIsFadingOut(false)
    setError(null)

    try {
      const supabase = createClient()

      const { data: authData } = await supabase.auth.getUser()
      if (authData?.user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('is_admin')
          .eq('id', authData.user.id)
          .single() as { data: { is_admin: boolean } | null }

        setIsAdmin(Boolean(profile && profile.is_admin))
      } else {
        setIsAdmin(false)
      }

      const minimumLoadTimePromise = new Promise((resolve) => setTimeout(resolve, 400))

      const fetchMatchesPromise = supabase
        .from('matches')
        .select(`*, home_team:teams!matches_home_team_id_fkey(*), away_team:teams!matches_away_team_id_fkey(*)`)
        .eq('competition', comp)
        .order('fase', { ascending: true })
        .order('kickoff', { ascending: true })

      const fetchTeamsPromise = supabase
        .from('teams')
        .select('*')
        .eq('competition', comp)
        .order('name', { ascending: true })

      const [matchesRes, teamsRes] = await Promise.all([
        fetchMatchesPromise,
        fetchTeamsPromise,
        minimumLoadTimePromise,
      ])

      if (matchesRes.error) throw matchesRes.error
      if (teamsRes.error) throw teamsRes.error

      const fetchedMatches = (matchesRes.data as MatchWithTeams[]) || []
      setMatches(fetchedMatches)
      setTeams((teamsRes.data as Team[]) || [])

      const maxRegularFase = comp === 'futsal' ? 3 : 11

      const fasesNumericas = Array.from(
        new Set(
          fetchedMatches
            .map((m) => m.fase)
            .filter((fase): fase is number => fase >= 1 && fase <= maxRegularFase)
        )
      ).sort((a, b) => a - b)

      const playoffs = fetchedMatches.filter((m) => !!m.round_name && m.fase > maxRegularFase)
      const playoffsNombres: string[] = []
      playoffs.forEach((match) => {
        if (match.round_name && !playoffsNombres.includes(match.round_name)) {
          playoffsNombres.push(match.round_name)
        }
      })

      const todasLasInstancias: (number | string)[] = [...fasesNumericas, ...playoffsNombres]
      setAvailableInstances(todasLasInstancias)

      const activeMatch = fetchedMatches.find((m) => m.status === 'pending')
      if (activeMatch) {
        if (activeMatch.fase >= 1 && activeMatch.fase <= maxRegularFase) {
          setCurrentInstance(activeMatch.fase)
        } else if (activeMatch.round_name) {
          setCurrentInstance(activeMatch.round_name)
        }
      } else if (todasLasInstancias.length > 0) {
        setCurrentInstance(todasLasInstancias[todasLasInstancias.length - 1])
      } else {
        setCurrentInstance(1)
      }
    } catch (err: any) {
      console.error(err)
      setError(`Error al cargar datos: ${err.message}`)
    } finally {
      setIsFadingOut(true)
      setTimeout(() => setLoading(false), 400)
    }
  }, [])

  useEffect(() => {
    loadData(competition)
  }, [competition, loadData])

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = 2.0
    }
  }, [loading])

  const formatLocalDatetime = (isoOrNow?: string) => {
    const date = isoOrNow ? new Date(isoOrNow) : new Date()
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    const hours = String(date.getHours()).padStart(2, '0')
    const minutes = String(date.getMinutes()).padStart(2, '0')
    return `${year}-${month}-${day}T${hours}:${minutes}`
  }

  const handleOpenModal = (match?: MatchWithTeams) => {
    if (match) {
      setFormData({
        id: match.id,
        competition: match.competition || competition,
        fase: match.fase,
        zone_code: match.zone_code || '',
        stage_type: match.stage_type || (competition === 'futsal' ? 'group' : 'league'),
        home_team_id: match.home_team_id,
        away_team_id: match.away_team_id,
        home_seed: match.home_seed || '',
        away_seed: match.away_seed || '',
        kickoff: formatLocalDatetime(match.kickoff),
        status: match.status,
        home_goals: match.home_goals,
        away_goals: match.away_goals,
        home_penalties: match.home_penalties,
        away_penalties: match.away_penalties,
        round_name: match.round_name || '',
        leg: match.leg,
        aggregate_tie_id: match.aggregate_tie_id,
      })
    } else {
      setFormData({
        competition,
        fase: typeof currentInstance === 'number' ? currentInstance : competition === 'futsal' ? 4 : 12,
        zone_code: '',
        stage_type: competition === 'futsal' ? 'group' : 'league',
        home_seed: '',
        away_seed: '',
        kickoff: formatLocalDatetime(),
        status: 'pending',
        leg: 1,
        round_name: '',
      })
    }
    setIsModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const supabase = createClient()

      const payload = {
        competition: (formData.competition || competition) as Competition,
        fase: Number(formData.fase),
        zone_code: formData.zone_code || null,
        stage_type: formData.stage_type || (competition === 'futsal' ? 'group' : 'league'),
        home_team_id: formData.home_team_id || null,
        away_team_id: formData.away_team_id || null,
        home_seed: formData.home_seed || null,
        away_seed: formData.away_seed || null,
        kickoff: new Date(formData.kickoff as string).toISOString(),
        status: formData.status,
        home_goals: formData.home_goals === '' || formData.home_goals === undefined ? null : formData.home_goals,
        away_goals: formData.away_goals === '' || formData.away_goals === undefined ? null : formData.away_goals,
        home_penalties: formData.home_penalties === '' || formData.home_penalties === undefined ? null : formData.home_penalties,
        away_penalties: formData.away_penalties === '' || formData.away_penalties === undefined ? null : formData.away_penalties,
        round_name: formData.round_name || null,
        leg: formData.leg || null,
        aggregate_tie_id: formData.aggregate_tie_id || null,
      }

      if (formData.id) {
        // @ts-ignore
        const { error: updateError } = await supabase.from('matches').update(payload).eq('id', formData.id)
        if (updateError) throw updateError
      } else {
        // @ts-ignore
        const { error: insertError } = await supabase.from('matches').insert([payload])
        if (insertError) throw insertError
      }

      setIsModalOpen(false)
      loadData(competition)
    } catch (err: any) {
      console.error(err)
      alert(`Error al guardar: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const handlePrevInstance = () => {
    const currentIndex = availableInstances.indexOf(currentInstance)
    if (currentIndex > 0) {
      setCurrentInstance(availableInstances[currentIndex - 1])
    }
  }

  const handleNextInstance = () => {
    const currentIndex = availableInstances.indexOf(currentInstance)
    if (currentIndex < availableInstances.length - 1) {
      setCurrentInstance(availableInstances[currentIndex + 1])
    }
  }

  if (loading) {
    return (
      <div
        className={`w-full min-h-screen flex items-center justify-center transition-opacity duration-500 ease-in-out ${
          isFadingOut ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <video
          ref={videoRef}
          autoPlay
          loop
          muted
          playsInline
          className="hidden md:block w-48 h-48 md:w-78 md:h-78 object-contain opacity-20 -mt-[200px]"
        >
          <source src="/assets/loader2.mov" type='video/mp4; codecs="hvc1"' />
          <source src="/assets/loader2.webm" type="video/webm" />
        </video>
      </div>
    )
  }

  if (isAdmin === false) {
    return (
      <div className="w-full min-h-screen flex flex-col items-center justify-center p-4">
        <h2 className="text-2xl font-bold text-gray-800 mb-4">Acceso Denegado</h2>
        <p className="mb-4">No tenés permisos de administrador para ver esta página.</p>
        <Link href="/" className="bg-[#043AB7] text-white px-6 py-2 font-bold uppercase">
          Volver al inicio
        </Link>
      </div>
    )
  }

  const matchesToShow = matches.filter((m) =>
    typeof currentInstance === 'number' ? m.fase === currentInstance : m.round_name === currentInstance
  )

  return (
    <div className="relative w-full min-h-screen pb-20">
      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-up {
          animation: fadeUp 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
          opacity: 0;
        }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
      `}</style>

      <div className="relative z-10 w-full max-w-5xl mx-auto px-4 py-8">
        {/* Solapa Liga / Futsal */}
        <div className="flex justify-center mb-6 animate-fade-up" style={{ animationDelay: '30ms' }}>
          <div className="inline-flex p-1 rounded-full bg-white/60 backdrop-blur-sm border border-white shadow-xs">
            {COMPETITIONS.map((item) => {
              const active = competition === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCompetition(item.id)}
                  className={`px-5 py-2 rounded-full text-xs md:text-sm font-black uppercase tracking-wider cursor-pointer transition-all ${
                    active
                      ? 'bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white shadow-xs'
                      : 'text-[#1e1e1e] hover:bg-white/70'
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>

        <div
          className="animate-fade-up mb-8 flex flex-col md:flex-row items-center justify-between gap-4"
          style={{ animationDelay: '100ms' }}
        >
          <h1 className="text-3xl md:text-5xl font-black tracking-tight text-[#1e1e1e]">
            Administración · {competition === 'liga' ? 'Liga' : 'Futsal'}
          </h1>
          <button
            onClick={() => handleOpenModal()}
            className="bg-linear-to-l from-[#2980FF] to-[#043AB7] border border-[#ffffff] backdrop-blur-sm text-white px-4 py-2 font-medium uppercase tracking-wider transition-colors w-full md:w-auto cursor-pointer"
          >
            Cargar Partido
          </button>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-100 border border-red-400 text-red-700 text-center font-semibold">
            {error}
          </div>
        )}

        <div
          className="animate-fade-up flex justify-center items-center gap-4 md:gap-8 mb-8"
          style={{ animationDelay: '200ms' }}
        >
          <button
            onClick={handlePrevInstance}
            disabled={availableInstances.length === 0 || currentInstance === availableInstances[0]}
            className="px-4 py-2 md:px-6 md:py-3 text-sm md:text-base text-[#1e1e1e] font-bold tracking-wide hover:opacity-70 cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed transition-all duration-300"
          >
            Anterior
          </button>

          <span className="font-black text-lg md:text-2xl text-[#1e1e1e] min-w-[140px] text-center border-b-2 border-[#1e1e1e] pb-1 uppercase tracking-wider">
            {typeof currentInstance === 'number' ? `Fecha ${currentInstance}` : currentInstance}
          </span>

          <button
            onClick={handleNextInstance}
            disabled={
              availableInstances.length === 0 ||
              currentInstance === availableInstances[availableInstances.length - 1]
            }
            className="px-4 py-2 md:px-6 md:py-3 text-sm md:text-base text-[#1e1e1e] font-bold tracking-wide hover:opacity-70 cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed transition-all duration-300"
          >
            Siguiente
          </button>
        </div>

        <div
          className="animate-fade-up w-full border border-white overflow-hidden shadow-xs bg-white/60 backdrop-blur-md"
          style={{ animationDelay: '300ms' }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse whitespace-nowrap min-w-[700px]">
              <thead>
                <tr className="bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white text-[10px] md:text-xs uppercase tracking-wider font-bold">
                  <th className="p-3 md:p-4 border-b border-white">ID</th>
                  <th className="p-3 md:p-4 border-b border-white">Fecha y Hora</th>
                  <th className="p-3 md:p-4 border-b border-white">Partido</th>
                  <th className="p-3 md:p-4 border-b border-white text-center">Instancia</th>
                  <th className="p-3 md:p-4 border-b border-white text-center">Estado</th>
                  <th className="p-3 md:p-4 border-b border-white text-center">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {matchesToShow.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-500 font-medium">
                      No hay partidos en esta instancia.
                    </td>
                  </tr>
                ) : (
                  matchesToShow.map((match, idx) => {
                    const homeBadge = getTeamBadgeUrl(match.home_team?.badge_svg, competition)
                    const awayBadge = getTeamBadgeUrl(match.away_team?.badge_svg, competition)
                    return (
                      <tr
                        key={match.id}
                        className={`border-b border-white/50 transition-colors ${
                          idx % 2 !== 0 ? 'bg-white/30' : 'bg-transparent'
                        } hover:bg-gray-100/50`}
                      >
                        <td className="p-3 text-xs text-gray-500 font-mono">#{match.id}</td>
                        <td className="p-3 text-sm font-semibold text-gray-800">
                          {new Date(match.kickoff).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}
                        </td>
                        <td className="p-3 font-bold text-gray-900 text-sm md:text-base">
                          <div className="flex items-center gap-2">
                            {homeBadge ? (
                              <img
                                src={homeBadge}
                                alt={match.home_team?.name || ''}
                                className="w-10 h-10 object-contain opacity-90"
                              />
                            ) : (
                              <span className="px-2 h-10 flex items-center justify-center font-bold text-gray-400 text-xs">
                                {match.home_seed || 'TBD'}
                              </span>
                            )}

                            <span className="text-[#1e1e1e] px-2 py-0.5 rounded text-xl">
                              {match.home_goals ?? '-'} : {match.away_goals ?? '-'}
                            </span>

                            {awayBadge ? (
                              <img
                                src={awayBadge}
                                alt={match.away_team?.name || ''}
                                className="w-10 h-10 object-contain opacity-90"
                              />
                            ) : (
                              <span className="px-2 h-10 flex items-center justify-center font-bold text-gray-400 text-xs">
                                {match.away_seed || 'TBD'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-center text-sm font-bold text-[#1e1e1e]">
                          {match.round_name
                            ? `${match.round_name}${match.leg ? ` (L${match.leg})` : ''}`
                            : `Fase ${match.fase}${match.zone_code ? ` · Z${match.zone_code}` : ''}`}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`text-sm px-2 py-1 font-bold ${
                              match.status === 'finished' ? 'text-green-600' : 'text-[#1e1e1e]'
                            }`}
                          >
                            {match.status === 'finished'
                              ? 'Finalizado'
                              : match.status === 'pending'
                                ? 'Pendiente'
                                : match.status}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => handleOpenModal(match)}
                            className="text-xs rounded-full border border-[#1e1e1e] text-[#1e1e1e] px-3 py-1 font-bold uppercase transition-colors cursor-pointer hover:bg-[#1e1e1e] hover:text-white"
                          >
                            Editar
                          </button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white/95 border border-white/50 shadow-2xl w-full max-w-2xl p-6 relative animate-fade-up mt-10 mb-10">
            <button
              onClick={() => setIsModalOpen(false)}
              className="absolute top-4 right-4 text-gray-500 hover:text-black font-black text-xl cursor-pointer"
            >
              X
            </button>

            <h2 className="text-2xl font-black uppercase text-[#043AB7] mb-6 border-b-2 border-[#043AB7] pb-2">
              {formData.id ? `Editar Partido #${formData.id}` : `Nuevo Partido · ${competition === 'liga' ? 'Liga' : 'Futsal'}`}
            </h2>

            <form onSubmit={handleSave} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fase / Fecha</label>
                  <input
                    type="number"
                    required
                    value={formData.fase ?? ''}
                    onChange={(e) => setFormData({ ...formData, fase: parseInt(e.target.value, 10) })}
                    className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fecha y Hora (Kickoff)</label>
                  <input
                    type="datetime-local"
                    required
                    value={formData.kickoff || ''}
                    onChange={(e) => setFormData({ ...formData, kickoff: e.target.value })}
                    className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Etapa</label>
                  <select
                    value={formData.stage_type || 'league'}
                    onChange={(e) => setFormData({ ...formData, stage_type: e.target.value })}
                    className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden bg-white"
                  >
                    {STAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Zona (Futsal)</label>
                  <select
                    value={formData.zone_code || ''}
                    onChange={(e) => setFormData({ ...formData, zone_code: e.target.value })}
                    className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden bg-white"
                  >
                    <option value="">Sin zona</option>
                    <option value="A">Zona A</option>
                    <option value="B">Zona B</option>
                    <option value="C">Zona C</option>
                    <option value="D">Zona D</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Ronda (Playoffs)</label>
                  <input
                    type="text"
                    placeholder="Ej: Repechaje, Cuartos"
                    value={formData.round_name || ''}
                    onChange={(e) => setFormData({ ...formData, round_name: e.target.value })}
                    className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden"
                  />
                </div>
              </div>

              <div className="bg-gray-100/50 p-4 border border-gray-200">
                <div className="grid grid-cols-2 gap-6 items-start">
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Local</label>
                      <select
                        value={formData.home_team_id || ''}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            home_team_id: e.target.value ? parseInt(e.target.value, 10) : null,
                          })
                        }
                        className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden bg-white"
                      >
                        <option value="">TBD (Por Definir)</option>
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Seed Local (Ej: 2A)</label>
                      <input
                        type="text"
                        placeholder="Opcional"
                        value={formData.home_seed || ''}
                        onChange={(e) => setFormData({ ...formData, home_seed: e.target.value })}
                        className="w-full border-2 border-gray-300 p-1.5 text-sm font-bold focus:border-[#043AB7] outline-hidden bg-white"
                      />
                    </div>
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Goles</label>
                        <input
                          type="number"
                          placeholder="-"
                          value={formData.home_goals ?? ''}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              home_goals: e.target.value === '' ? null : parseInt(e.target.value, 10),
                            })
                          }
                          className="w-full border-2 border-gray-300 p-2 text-center text-xl font-black focus:border-[#043AB7] outline-hidden"
                        />
                      </div>
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Penales</label>
                        <input
                          type="number"
                          placeholder="-"
                          value={formData.home_penalties ?? ''}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              home_penalties: e.target.value === '' ? null : parseInt(e.target.value, 10),
                            })
                          }
                          className="w-full border-2 border-gray-300 p-2 text-center text-xl font-bold text-gray-500 focus:border-[#043AB7] outline-hidden"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Visitante</label>
                      <select
                        value={formData.away_team_id || ''}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            away_team_id: e.target.value ? parseInt(e.target.value, 10) : null,
                          })
                        }
                        className="w-full border-2 border-gray-300 p-2 font-bold focus:border-[#043AB7] outline-hidden bg-white"
                      >
                        <option value="">TBD (Por Definir)</option>
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Seed Visitante (Ej: 3D)</label>
                      <input
                        type="text"
                        placeholder="Opcional"
                        value={formData.away_seed || ''}
                        onChange={(e) => setFormData({ ...formData, away_seed: e.target.value })}
                        className="w-full border-2 border-gray-300 p-1.5 text-sm font-bold focus:border-[#043AB7] outline-hidden bg-white"
                      />
                    </div>
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Goles</label>
                        <input
                          type="number"
                          placeholder="-"
                          value={formData.away_goals ?? ''}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              away_goals: e.target.value === '' ? null : parseInt(e.target.value, 10),
                            })
                          }
                          className="w-full border-2 border-gray-300 p-2 text-center text-xl font-black focus:border-[#043AB7] outline-hidden"
                        />
                      </div>
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Penales</label>
                        <input
                          type="number"
                          placeholder="-"
                          value={formData.away_penalties ?? ''}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              away_penalties: e.target.value === '' ? null : parseInt(e.target.value, 10),
                            })
                          }
                          className="w-full border-2 border-gray-300 p-2 text-center text-xl font-bold text-gray-500 focus:border-[#043AB7] outline-hidden"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-4 border-t-2 border-gray-200">
                <div className="w-full md:w-1/3">
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Estado del Partido</label>
                  <select
                    value={formData.status || 'pending'}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="w-full border-2 border-gray-300 p-2 font-black uppercase focus:border-[#043AB7] outline-hidden bg-white"
                  >
                    <option value="pending">Pendiente</option>
                    <option value="live">En Vivo</option>
                    <option value="finished">Finalizado</option>
                  </select>
                </div>

                <div className="flex gap-4 w-full md:w-auto">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="flex-1 px-6 py-3 font-bold text-gray-500 uppercase hover:bg-gray-100 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 bg-[#043AB7] hover:bg-black text-white px-8 py-3 font-black uppercase tracking-widest transition-colors shadow-md disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? 'Guardando...' : 'Guardar'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
