// La confirmación de un preajuste que la pide (D5 e invariante 1): una vez por conversación y sin guardarse.
// La ventana principal y el mini chat usan la misma, con los mismos `data-testid` de siempre.
import type { PendingPermission } from "./permissions";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

export function PermissionDialog({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: PendingPermission | null;
  onCancel: () => void;
  onConfirm: (pending: PendingPermission) => void;
}) {
  if (!pending) return null;
  return (
    <Dialog
      testId="full-access-dialog"
      title={`¿Activar ${pending.label} en esta conversación?`}
      description={`${pending.description} No se guarda como predeterminado.`}
      onClose={onCancel}
      footer={
        <>
          <Button size="md" data-autofocus="" data-testid="full-access-cancel" onClick={onCancel}>
            Cancelar
          </Button>
          <Button size="md" variant="destructive" data-testid="full-access-confirm" onClick={() => onConfirm(pending)}>
            {pending.confirm}
          </Button>
        </>
      }
    />
  );
}
