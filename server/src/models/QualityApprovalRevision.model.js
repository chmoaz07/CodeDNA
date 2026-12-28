const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  owner:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
  project:{type:mongoose.Schema.Types.ObjectId,required:true,immutable:true},
  digest:{type:String,required:true,immutable:true},
  evidence:{type:mongoose.Schema.Types.Mixed,required:true,immutable:true}
},{strict:'throw',versionKey:false});
schema.index({owner:1,project:1,digest:1},{unique:true});
module.exports=mongoose.model('QualityApprovalRevision',schema);
