using System;
using System.IO;
using SolidWorks.Interop.sldworks;
using System.Runtime.InteropServices;
class Bloom{
 static ISldWorks app;
 static string dir=Directory.GetCurrentDirectory();
 static void Log(string text){Console.WriteLine(text);File.AppendAllText("slots.log",text+"\n");}
 [STAThread] static int Main(string[] args){
 try{
 try{app=(ISldWorks)Marshal.GetActiveObject("SldWorks.Application");}catch{app=(ISldWorks)Activator.CreateInstance(Type.GetTypeFromProgID("SldWorks.Application"));}
 if(app.GetDocumentCount()!=0)throw new Exception("Close all SolidWorks documents before generation.");
 Log(app.RevisionNumber());
 app.CommandInProgress=true;
 Build();
 return 0;
 }catch(Exception e){Log(e.ToString());return 1;}
 finally{if(app!=null)app.CommandInProgress=false;}
 }
 static ModelDoc2 doc; static SketchManager sm;
 static void Start(){
 doc=(ModelDoc2)app.NewDocument(Path.Combine(System.Environment.GetEnvironmentVariable("SW_TEMPLATE_DIR") ?? @"C:\ProgramData\SOLIDWORKS\SOLIDWORKS 2024\templates","gb_part.prtdot"),0,0,0);
 if(doc==null)throw new Exception("template failed");
 sm=doc.SketchManager;
 }
static void Plane(int idx=1){
 doc.ClearSelection2(true);
 for(Feature f=(Feature)doc.FirstFeature();f!=null;f=(Feature)f.GetNextFeature()){
 if(f.GetTypeName2()=="RefPlane" && --idx==0){if(!f.Select2(false,0))throw new Exception("select");sm.InsertSketch(true);sm.AddToDB=true;return;}
 }throw new Exception("plane");}
 static void L(double a,double b,double c,double d){if(a!=c||b!=d)sm.CreateLine(a/1000,b/1000,0,c/1000,d/1000,0);}
 static void A(double x,double y,double a,double b,double c,double d){sm.CreateArc(x/1000,y/1000,0,a/1000,b/1000,0,c/1000,d/1000,0,1);}
 static void R(double x,double y,double w,double h,double r){
 double l=x-w/2,t=y+h/2,b=y-h/2,k=x+w/2;
 L(l+r,b,k-r,b);A(k-r,b+r,k-r,b,k,b+r);L(k,b+r,k,t-r);A(k-r,t-r,k,t-r,k-r,t);
 L(k-r,t,l+r,t);A(l+r,t-r,l+r,t,l,t-r);L(l,t-r,l,b+r);A(l+r,b+r,l,b+r,l+r,b);}
 static void posts(double dia){foreach(int i in new int[]{-1,1})foreach(int j in new int[]{-1,1}) sm.CreateCircleByRadius(i*.0705,j*.0455,0,dia/2000);}
 static void Finish(string name,double depth,bool cut=false,bool reverse=false){
 sm.AddToDB=false;Feature sk=(Feature)sm.ActiveSketch;sm.InsertSketch(true);doc.ClearSelection2(true);sk.Select2(false,0);
 Feature f=cut?doc.FeatureManager.FeatureCut3(true,false,reverse,0,0,depth/1000,0,false,false,false,false,0,0,false,false,false,false,false,true,true,false,false,false,name=="Pilot holes"?3:0,name=="Pilot holes"?.067:0,false):
 doc.FeatureManager.FeatureExtrusion2(true,false,reverse,0,0,depth/1000,0,false,false,false,false,0,0,false,false,false,false,true,true,true,0,0,false);
 if(f==null)throw new Exception(name+" failed");f.Name=name;
 object[] bodies=(object[])((PartDoc)doc).GetBodies2(0,false);
 if(bodies==null||bodies.Length!=1)throw new Exception(name+" multiple bodies "+bodies.Length);
 Body2 body=(Body2)bodies[0];
 double[] m=(double[])body.GetMassProperties(1000);
 Log(name+" vol="+Math.Round(m[3]*1e9,1)+" cy="+Math.Round(m[1]*1000,4)+" cz="+Math.Round(m[2]*1000,3));}
 static void Save(string id){doc.MaterialPropertyValues=new double[]{1,1,1,0.35,0.85,0.14,0.2,0,0}; Log("color "+String.Join(",",(double[])doc.MaterialPropertyValues));
 doc.ForceRebuild3(false);doc.ShowNamedView2("*Isometric",7);doc.ViewZoomtofit2();
 foreach(string ext in new string[]{".SLDPRT",".STEP",".STL"}){
 string path=Path.Combine(dir,id+ext);int ret=doc.SaveAs3(path,0,1);Log(id+ext+" "+ret);if(!File.Exists(path))throw new Exception("save failed");}
 app.CloseDoc(doc.GetTitle());}
 static void Assemble(){
 int e=0,w=0;
 ModelDoc2[] parts=new ModelDoc2[2];
 string[] keys={"Base_X30","Lid"};
 for(int i=0;i<2;i++)parts[i]=app.OpenDoc6(Path.Combine(dir,keys[i]+".SLDPRT"),1,1,"",ref e,ref w);
 doc=(ModelDoc2)app.NewDocument(Path.Combine(System.Environment.GetEnvironmentVariable("SW_TEMPLATE_DIR") ?? @"C:\ProgramData\SOLIDWORKS\SOLIDWORKS 2024\templates","gb_assembly.asmdot"),0,0,0);
 AssemblyDoc assy=(AssemblyDoc)doc;
 MathUtility mu=(MathUtility)app.GetMathUtility();
 for(int i=0;i<2;i++){
 Component2 c=assy.AddComponent5(parts[i].GetPathName(),0,"",false,"",0,0,0);
 if(c==null)throw new Exception("Insert failed");
 double s=i==0?1:-1;
 c.Transform2=(MathTransform)mu.CreateTransform(new double[]{1,0,0,0,s,0,0,0,s,0,0,i==0?0:.070,1,0,0,0});
 doc.ClearSelection2(true);c.Select4(false,null,false);assy.FixComponent();
 Log(String.Join(",",(double[])c.Transform2.ArrayData));}
 doc.ForceRebuild3(false);doc.ShowNamedView2("*Isometric",7);doc.ViewZoomtofit2();
 foreach(string ext in new string[]{".SLDASM",".STEP"})Log("Assembly "+ext+" "+doc.SaveAs3(Path.Combine(dir,"Bloom160_X30"+ext),0,1));
 app.CloseDoc(doc.GetTitle());
 foreach(string k in keys)app.CloseDoc(k+".SLDPRT");}
  static void RoundEdge(){
 doc.ClearSelection2(true);
 Body2 body=(Body2)((object[])((PartDoc)doc).GetBodies2(0,false))[0];
 int n=0;
 foreach(Edge edge in (object[])body.GetEdges()){
 double[] a=(double[])((Vertex)edge.GetStartVertex()).GetPoint(), b=(double[])((Vertex)edge.GetEndVertex()).GetPoint();
 if(Math.Abs(a[2])+Math.Abs(b[2])<1e-7 && n==0 && ((Entity)edge).Select4(true,null)) n++;
 }
 Log("Edges "+n);if(n!=1)throw new Exception("edge count");
 Feature fil=(Feature)doc.FeatureManager.FeatureFillet3(195,.002,.002,0,0,0,0,null,null,null,null,null,null,null);
 if(fil==null){app.CloseDoc(doc.GetTitle());throw new Exception("Fillet failed");}
 fil.Name="Outer rim R2";doc.ClearSelection2(true);
 } static void Build(){
 dir=Path.Combine(dir,"Bloom160_X30");if(Directory.Exists(dir)) throw new IOException("Use a fresh output folder."); Directory.CreateDirectory(dir);
 Start();
 Plane();R(0,0,160,110,20);Finish("Lid 3mm",3);RoundEdge();
 Plane();foreach(int s in new int[]{-1,1}){R(0,s*50.6,104,3,1);R(s*75.6,0,3,52,1);}Finish("Alignment tabs",6);
 Plane();posts(3.5);Finish("M3 clearance",8,true,true);
 Plane();R(-44,-15,15,5,2.5);R(5,-10,15,5,2.5);R(49,27,15,5,2.5);Finish("Three cable slots",8,true,true);
 Save("Lid");
 Start();
 Plane();R(0,0,160,110,20);Finish("Floor 3mm",3);
 Plane();R(0,0,160,110,20);R(0,0,155,105,17.5);Finish("Wall 2.5mm",67);
 Plane();posts(10);Finish("Corner bosses",67);RoundEdge();
 Plane();posts(2.6);Finish("Pilot holes",14,true,false);
 Plane(2);Log(String.Join(",",(double[])sm.ActiveSketch.ModelToSketchTransform.ArrayData));R(-50,-35,5,40,2.5);Finish("TFT cable",65,true,false);
 Plane(2);R(-32,-14,20,16,3);Finish("USB access",65,true,true);
  Plane(3);
 double[] m=(double[])sm.ActiveSketch.ModelToSketchTransform.ArrayData;
 Log("Side "+String.Join(",",m));
 double width=15,height=8, yy=45-width/2,zz=5+height/2;
 double sx=m[3]*yy+m[6]*zz,sy=m[4]*yy+m[7]*zz;
 Log("Side center "+sx+" "+sy);
 if(Math.Abs(m[2])<.99)throw new Exception("wrong plane");
 R(sx,sy,Math.Abs(m[3])>.9?width:height,Math.Abs(m[3])>.9?height:width,1.5);
 Finish("Left cable",90,true,m[2]<0);
 Save("Base_X30");
 Assemble();
 }
}
