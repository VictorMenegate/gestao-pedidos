/** Erro de regra de negócio: a mensagem chega à tela. */
export class ErroDeRegra extends Error {
  status: 400 | 404 | 409 | 422
  constructor(mensagem: string, status: 400 | 404 | 409 | 422 = 422) {
    super(mensagem)
    this.status = status
  }
}
