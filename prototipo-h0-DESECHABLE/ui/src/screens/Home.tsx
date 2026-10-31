import { Composer } from "../components/Composer";

export function Home({ onSend }: { onSend: (text: string) => void }) {
  return (
    <div data-testid="screen-home" className="flex min-h-0 flex-1 flex-col items-center justify-center bg-canvas px-6 pt-6 pb-[120px]">
      <div className="flex w-full max-w-[760px] flex-col gap-5">
        <h1 className="m-0 text-center text-[30px] font-medium tracking-[-0.02em]">¿Qué hacemos en AgentForgeV2?</h1>
        <Composer variant="home" onSend={onSend} />
      </div>
    </div>
  );
}
