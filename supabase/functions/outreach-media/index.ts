import { handleMedia } from './handler.ts';
Deno.serve(req=>handleMedia(req));
