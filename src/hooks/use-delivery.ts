import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

export type OrderStatus = 'received' | 'preparing' | 'ready' | 'out_for_delivery' | 'delivered' | 'cancelled';
export interface DeliveryOrder {
  revision: string; can_request_cancel: boolean;
  cancellation?: { reason: string; operator: string; role: string; at: string; previous: string;
    payment: string; source: string | null; feeReview: boolean; sourceReview: boolean } | null;
  id: string; order_number: number; customer_name: string; customer_phone: string;
  street: string; address_number: string; neighborhood: string; complement: string | null;
  reference_point: string | null; cep: string | null; notes: string | null;
  subtotal: string; delivery_fee: string; total: string; payment_method: string;
  cash_change_for: string | null; payment_status: string; order_status: OrderStatus;
  print_status: string | null; print_attempts: number | null;
  motoboy_id: string | null; motoboy_name: string | null; motoboy_assigned_at: string | null;
  settlement_preview: {type:string; amount_cents:number; change_cents:number; net_cents:number}[] | null; settlement_preview_at:string | null;
  finance_test_sale_id:number | null; finance_test_daily_number:number | null; finance_test_at:string | null;
  document_test_type:'quote'|'fiscal'|null; document_test_at:string|null;
  source_created_at: string; received_at: string; updated_at: string;
  items: { id: string; product_name: string; category?:string|null; quantity: number; unit_price: string; flavors: string[] }[];
}
interface DeliveryResponse { store: string; orders: DeliveryOrder[]; checked_at: string; }
const KEY = ['delivery-dev-orders'] as const;

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: 'Sessão encerrada. Entre novamente no PDV.',
      403: 'Seu perfil não possui acesso ao Delivery.',
      404: 'Módulo de testes desativado no servidor.',
      409: 'Pedido alterado em outra tela ou sem motoboy. Atualize e tente novamente.',
      503: 'Banco de desenvolvimento indisponível. Confira a conexão.',
    };
    throw Object.assign(new Error(messages[response.status] || 'Não foi possível concluir a operação.'), { status: response.status });
  }
  return response.json();
}

export function useDelivery() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => request<DeliveryResponse>('/api/delivery/orders', { signal }),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    retry: false,
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: (body: { id: string; expected: OrderStatus; next: OrderStatus }) =>
      request('/api/delivery/status', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
  return { query, mutation };
}
