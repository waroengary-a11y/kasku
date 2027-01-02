// Endpoint terpisah agar klien baru tidak mengirim batch harga ke
// Worker lama yang hanya memahami PATCH pengaturan biasa.
import { PATCH as patchSettings } from "../channel-settings/route";

export async function PATCH(request: Request) {
  return patchSettings(request);
}
