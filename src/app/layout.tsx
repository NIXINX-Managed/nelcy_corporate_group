import type {Metadata,Viewport} from "next";
import {Suspense} from "react";
import {headers} from "next/headers";
import {connection} from "next/server";
import PwaRegistration from "@/components/pwa-registration";
import CorporateAccessBoundary from "@/components/corporate-access-boundary";
import ServiceUnavailable from "@/components/service-unavailable";
import {checkCorporateLicense} from "@/lib/nixinx-control-server";
import "./globals.css";

export const metadata:Metadata={
 title:"Nelcy Corporate Group | Financial Control",
 description:"Control financiero de empresas, movimientos internos y ámbito personal",
 applicationName:"Nelcy Finance",
 appleWebApp:{capable:true,statusBarStyle:"black-translucent",title:"Nelcy Finance"},
 icons:{icon:[{url:"/nixinx-corporate.svg?v=2.1",type:"image/svg+xml",sizes:"any"}],apple:[{url:"/brand-icon?size=180&v=2.1",type:"image/png",sizes:"180x180"}]}
};
export const viewport:Viewport={width:"device-width",initialScale:1,themeColor:"#F8F9FA"};

async function CorporateEntitlementBoundary({children}:{children:React.ReactNode}){
 await connection();
 const host=(await headers()).get("host")||"";
 const decision=await checkCorporateLicense(host);
 return decision.allowed
   ?<CorporateAccessBoundary environment={process.env.VERCEL_ENV === "production" ? "production" : "preview"} referenceCode={decision.referenceCode}>
      <PwaRegistration/>{children}
    </CorporateAccessBoundary>
   :<ServiceUnavailable referenceCode={decision.referenceCode}/>;
}
export default function RootLayout({children}:Readonly<{children:React.ReactNode}>){
 return <html lang="es"><body>
  <Suspense fallback={<main style={{padding:48,color:"#e6edf7",background:"#0b1425",minHeight:"100vh"}}>Validando acceso al servicio…</main>}>
   <CorporateEntitlementBoundary>{children}</CorporateEntitlementBoundary>
  </Suspense>
 </body></html>;
}
