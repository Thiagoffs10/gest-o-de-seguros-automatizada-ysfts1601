import { useCallback, useEffect, useState } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { VisaoGeralTab } from '@/components/dashboard/VisaoGeralTab'
import { PainelAlertasTab } from '@/components/dashboard/PainelAlertasTab'
import { Client, Policy, Seguradora } from '@/types'
import { getClients } from '@/services/clients'
import { getPolicies } from '@/services/policies'
import { getSeguradoras } from '@/services/seguradoras'
import { formatCurrency } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'

export default function Dashboard() {
  const [clients, setClients] = useState<Client[]>([])
  const [policies, setPolicies] = useState<Policy[]>([])
  const [seguradoras, setSeguradoras] = useState<Seguradora[]>([])
  const [loading, setLoading] = useState(true)

  const { toast } = useToast()

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const [clientsData, policiesData, seguradorasData] = await Promise.all([
        getClients(),
        getPolicies(),
        getSeguradoras(),
      ])
      setClients(clientsData)
      setPolicies(policiesData)
      setSeguradoras(seguradorasData)
    } catch (err) {
      console.error('Erro ao carregar dados do dashboard:', err)
      toast({
        title: 'Erro ao carregar dados',
        description: 'Não foi possível carregar os dados do dashboard.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const formatValue = useCallback((v: number) => formatCurrency(v), [])

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
      </div>

      <Tabs defaultValue="visao-geral" className="space-y-6">
        <TabsList>
          <TabsTrigger value="visao-geral">Visão Geral</TabsTrigger>
          <TabsTrigger value="alertas">Painel de Alertas</TabsTrigger>
        </TabsList>

        <TabsContent value="visao-geral">
          <VisaoGeralTab
            clients={clients}
            policies={policies}
            seguradoras={seguradoras}
            loading={loading}
            formatValue={formatValue}
          />
        </TabsContent>

        <TabsContent value="alertas">
          <PainelAlertasTab policies={policies} loading={loading} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
