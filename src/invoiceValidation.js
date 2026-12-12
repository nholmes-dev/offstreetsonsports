// Shared validation prevents the browser and API silently shortening financial records.
export const INVOICE_FIELDS={
 sellerName:['Legal seller name and trading name',500],
 sellerAddress:['Seller address (including legal service address)',1000],
 sellerContact:['Seller contact details',500],
 buyerName:['Customer / business name',500],
 buyerAddress:['Customer billing address',1000],
 description:['Detailed goods and services supplied',4000],
 supplyDate:['Actual supply date',10]
};
export const SETTINGS_FIELDS={
 seller_name:['Legal business name',500],
 seller_address:['Business address',1000],
 seller_contact:['Contact details',500],
 payment_details:['Payment / bank details (private)',1000],
 payment_terms:['Payment terms (private)',2000]
};
export function fieldError(values,fields,required=false){
 for(const [key,[label,max]] of Object.entries(fields)){
  const value=values[key];
  if(typeof value!=='string')return label+' must be text.';
  if(required&&!value.trim())return label+' is required.';
  if(value.length>max)return label+' exceeds '+max+' characters. Shorten it before saving.';
 }
 return '';
}
