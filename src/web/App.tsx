import { Atualizar } from './comum.tsx'
import { useDados } from './kit/api.ts'
import { useRota } from './kit/rota.ts'
import { Casca, Vazio } from './kit/ui.tsx'
import { Canais } from './telas/Canais.tsx'
import { Novo } from './telas/Novo.tsx'
import { Pedidos } from './telas/Pedidos.tsx'
import { Produtos } from './telas/Produtos.tsx'
import { Repetidos } from './telas/Repetidos.tsx'

export function App() {
  const { partes } = useRota()
  const avisos = useDados<{ falhas: number; vinculos: number; repetidos: number }>('/api/avisos')
  const a = avisos.dados
  const tela = { undefined: <Pedidos />, novo: <Novo />, repetidos: <Repetidos />, produtos: <Produtos />, canais: <Canais /> }[String(partes[0])]
  return (
    <Atualizar value={avisos.recarregar}>
      <Casca nome="Pedidos" itens={[
        { para: '/', rotulo: 'Pedidos' }, { para: '/repetidos', rotulo: 'Repetidos', conta: a?.repetidos }, { para: '/produtos', rotulo: 'Produtos', conta: a?.vinculos }, { para: '/canais', rotulo: 'Canais', conta: a?.falhas },
      ]}>{tela ?? <Vazio>Página não encontrada. <a href="#/">Ver pedidos</a></Vazio>}</Casca>
    </Atualizar>
  )
}
