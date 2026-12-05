import { startService } from '../../shared/service.js';
import router from './routes.js';

await startService('khata', router, 3003);
