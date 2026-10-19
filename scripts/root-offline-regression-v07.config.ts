// Full production test selection, with dotenv disabled for offline verification.
import original from "../vitest.config";

export default { ...original, envDir: false };
