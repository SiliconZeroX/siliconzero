import { Workbench } from "@/components/Workbench";
import { LocaleProvider } from "@/lib/locale";

export default function Page() {
  return <LocaleProvider><Workbench /></LocaleProvider>;
}
