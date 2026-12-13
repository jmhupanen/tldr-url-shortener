import mongoose from 'mongoose';

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to database');
  } catch {
    console.error('Failed to connect to database');
    process.exit(1);
  }
};

export default connectDB;
