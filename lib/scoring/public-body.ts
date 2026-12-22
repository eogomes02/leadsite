export function probablePublicBody(name: string, tags: Record<string,string>): boolean {
 const publicValues=/^(public|government|governmental|municipal|state|federal|government_agency)$/i;
 if(publicValues.test(tags["operator:type"] ?? "") || publicValues.test(tags.ownership ?? "")) return true;
 const normalized=name.normalize("NFD").replace(/\p{M}/gu,"");
 return /\b(clinica da familia|upa|posto de saude|escola municipal|delegacia|cras)\b/i.test(normalized);
}

